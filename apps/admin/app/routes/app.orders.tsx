import { Badge, Button, Card, IndexTable, Page, Text, Banner, InlineStack, Tabs } from '@shopify/polaris';
import { IntentButton } from '../components/IntentButton';
import { useState } from 'react';
import { Form, useLoaderData, useSearchParams } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { requireShop } from '../lib/shop.server';
import { useBase } from '../lib/base';
import { decryptForShop } from '../lib/crypto.server';
import { db } from '../db.server';

/** Intentos que el formulario no dejó pasar por lo que dice Figui del cliente. */
const BLOCK_FLAGS = ['FIGUI_BLACKLIST', 'FIGUI_LOW_DELIVERY', 'FIGUI_MEDIUM_DELIVERY', 'FIGUI_FEW_HISTORY'];
const BLOCK_LABEL: Record<string, string> = {
  FIGUI_LOW_DELIVERY: 'Cliente bloqueado por baja probabilidad de entrega',
  FIGUI_MEDIUM_DELIVERY: 'Cliente bloqueado por probabilidad de entrega media',
  FIGUI_FEW_HISTORY: 'Cliente bloqueado: poco historial y ningún pedido recibido',
  FIGUI_BLACKLIST: 'Cliente bloqueado: está en la lista negra de Figui',
};
const blockedWhere = { status: 'REJECTED' as const, riskFlags: { hasSome: BLOCK_FLAGS } };

export async function loader({ request }: LoaderFunctionArgs) {
  const { shop } = await requireShop(request);
  const url = new URL(request.url);
  const status = url.searchParams.get('status');

  const rows = await db.submission.findMany({
    where: {
      shopId: shop.id,
      ...(status === 'BLOCKED' ? blockedWhere
        : status === 'FAILED' || status === 'HELD' ? { status }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  /**
   * El resumen del pedido vive AQUÍ: solo lo ve el administrador.
   * La PII se descifra al vuelo y nunca sale del servidor sin necesidad.
   */
  const orders = rows.map((s) => {
    let pii: { firstName?: string; lastName?: string; phoneE164?: string; email?: string | null } = {};
    try {
      if (s.customerDataEnc) pii = JSON.parse(decryptForShop(shop.id, Buffer.from(s.customerDataEnc)));
    } catch { /* datos purgados por GDPR: la fila sigue, el contenido no */ }

    const totals = s.totals as { totalCents: number };
    const blockFlag = s.status === 'REJECTED' ? s.riskFlags.find((f) => BLOCK_FLAGS.includes(f)) : undefined;

    return {
      id: s.id,
      status: s.status,
      name: [pii.firstName, pii.lastName].filter(Boolean).join(' ') || '—',
      phone: pii.phoneE164 ?? '—',
      total: totals?.totalCents ? (totals.totalCents / 100).toLocaleString('en-US') : '—',
      orderName: s.shopifyOrderName,
      risk: s.riskScore,
      flags: s.riskFlags,
      hasGps: s.latitude != null,
      mapUrl: s.latitude != null ? `https://maps.google.com/?q=${s.latitude},${s.longitude}` : null,
      // Bloqueado: el motivo va aparte (no es un error).
      error: blockFlag ? null : s.lastError,
      blocked: blockFlag ? BLOCK_LABEL[blockFlag] : null,
      // Ya se creó en Shopify a pedido de la tienda: no se puede crear de nuevo.
      canForce: !!blockFlag && !s.shopifyOrderId,
      createdAt: s.createdAt.toLocaleString('es-DO'),
    };
  });

  const [failed, held, blocked] = await Promise.all([
    db.submission.count({ where: { shopId: shop.id, status: 'FAILED' } }),
    db.submission.count({ where: { shopId: shop.id, status: 'HELD' } }),
    db.submission.count({ where: { shopId: shop.id, ...blockedWhere, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
  ]);
  return { orders, failed, held, blocked, currency: shop.currency };
}

export async function action({ request }: ActionFunctionArgs) {
  const { shop } = await requireShop(request);
  const fd = await request.formData();

  /* Reintento manual: se vuelve a encolar en el outbox. El worker lo recoge en 2 s. */
  if (String(fd.get('intent')) === 'retry') {
    const id = String(fd.get('id'));
    const s = await db.submission.findFirstOrThrow({ where: { id, shopId: shop.id } });

    await db.$transaction([
      db.submission.update({ where: { id: s.id }, data: { status: 'PENDING', lastError: null } }),
      db.outboxEvent.create({
        data: { shopId: shop.id, type: 'ORDER_CREATE', payload: { submissionId: s.id } as object },
      }),
    ]);
  }

  /* Aprobar un pedido retenido: ahora sí se encola hacia Shopify. */
  if (String(fd.get('intent')) === 'approve') {
    const id = String(fd.get('id'));
    // Un retenido, o un bloqueado que la tienda decide crear igual.
    const s = await db.submission.findFirstOrThrow({
      where: { id, shopId: shop.id, shopifyOrderId: null, OR: [{ status: 'HELD' }, blockedWhere] },
    });
    await db.$transaction([
      db.submission.update({ where: { id: s.id }, data: { status: 'PENDING', lastError: null } }),
      db.outboxEvent.create({
        data: { shopId: shop.id, type: 'ORDER_CREATE', payload: { submissionId: s.id } as object },
      }),
    ]);
  }

  /* Rechazar un pedido retenido: no se crea en Shopify. Opción de bloquear el teléfono. */
  if (String(fd.get('intent')) === 'reject') {
    const id = String(fd.get('id'));
    const blockPhone = fd.get('blockPhone') === '1';
    const s = await db.submission.findFirstOrThrow({ where: { id, shopId: shop.id } });

    await db.submission.update({ where: { id: s.id }, data: { status: 'REJECTED' } });
    if (blockPhone && s.phoneHash) {
      await db.blocklistEntry.upsert({
        where: { shopId_type_valueHash: { shopId: shop.id, type: 'PHONE', valueHash: s.phoneHash } },
        update: {},
        create: { shopId: shop.id, type: 'PHONE', valueHash: s.phoneHash, reason: 'Rechazado manualmente' },
      });
    }
  }
  return null;
}

export default function Orders() {
  const { orders, failed, held, blocked, currency } = useLoaderData<typeof loader>();
  const [params, setParams] = useSearchParams();
  const base = useBase();
  // Desde Figui la descarga va por fetch (con la sesión en la cabecera, no en la URL).
  const downloadCsv = async () => {
    const res = await fetch('/figui/orders/export');
    if (!res.ok) return;
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pedidos-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const TAB_STATUS = [null, 'FAILED', 'HELD', 'BLOCKED'] as const;
  const initial = Math.max(0, TAB_STATUS.indexOf((params.get('status') ?? null) as never));
  const [tab, setTab] = useState(initial);

  const tabs = [
    { id: 'all', content: 'Todos' },
    { id: 'failed', content: `Con error${failed ? ` (${failed})` : ''}` },
    { id: 'held', content: `En revisión${held ? ` (${held})` : ''}` },
    { id: 'blocked', content: `Bloqueados${blocked ? ` (${blocked})` : ''}` },
  ];

  return (
    <Page
      title="Pedidos"
      subtitle="El resumen completo solo lo ves tú. El cliente nunca lo ve."
      secondaryActions={[{ content: 'Exportar CSV', ...(base === '/figui' ? { onAction: () => void downloadCsv() } : { url: '/app/orders/export', external: true }) }]}
    >
      {held > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="warning" title={`${held} pedido(s) esperan tu revisión`}>
            <p>
              Estos pedidos tienen riesgo alto y no se enviaron a Shopify automáticamente.
              Apruébalos o recházalos en la pestaña «En revisión».
            </p>
          </Banner>
        </div>
      )}
      {failed > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="critical" title={`${failed} pedido(s) no llegaron a Shopify`}>
            <p>
              Los datos están a salvo. Suele ser un código de provincia que Shopify no reconoce.
              Pulsa «Reintentar» tras corregirlo.
            </p>
          </Banner>
        </div>
      )}

      <Card padding="0">
        <Tabs
          tabs={tabs}
          selected={tab}
          onSelect={(i) => {
            setTab(i);
            const st = TAB_STATUS[i];
            setParams(st ? { status: st } : {});
          }}
        >
          {tab === 3 && (
            <div style={{ padding: '12px 16px 0' }}>
              <Text as="p" tone="subdued">
                Personas que intentaron pedir y el formulario no las dejó, por la protección de pedidos
                (lista negra o probabilidad de entrega en Figui). El pedido no se creó en Shopify.
                Si crees que es un buen cliente, toca «Crear el pedido igual».
              </Text>
            </div>
          )}
          <IndexTable
            itemCount={orders.length}
            selectable={false}
            headings={[
              { title: 'Cliente' }, { title: 'Teléfono' }, { title: 'Total' },
              { title: 'Pedido' }, { title: 'Ubicación' }, { title: 'Riesgo' },
              { title: 'Estado' }, { title: '' },
            ]}
          >
            {orders.map((o, i) => (
              <IndexTable.Row id={o.id} key={o.id} position={i}>
                <IndexTable.Cell>
                  <Text as="span" fontWeight="semibold">{o.name}</Text>
                  <div><Text as="span" variant="bodySm" tone="subdued">{o.createdAt}</Text></div>
                </IndexTable.Cell>
                <IndexTable.Cell>{o.phone}</IndexTable.Cell>
                <IndexTable.Cell>{currency === 'DOP' ? 'RD$ ' : ''}{o.total}</IndexTable.Cell>
                <IndexTable.Cell>{o.orderName ?? '—'}</IndexTable.Cell>
                <IndexTable.Cell>
                  {o.mapUrl ? (
                    <a href={o.mapUrl} target="_blank" rel="noreferrer">Ver mapa</a>
                  ) : (
                    <Text as="span" tone="subdued">Escrita</Text>
                  )}
                </IndexTable.Cell>
                <IndexTable.Cell>
                  {o.risk >= 50 ? (
                    <Badge tone="critical">{`Alto (${o.risk})`}</Badge>
                  ) : o.risk >= 25 ? (
                    <Badge tone="warning">{`Medio (${o.risk})`}</Badge>
                  ) : (
                    <Badge tone="success">Bajo</Badge>
                  )}
                  {o.flags.includes('GPS_PROVINCE_MISMATCH') && (
                    <div><Text as="span" variant="bodySm" tone="critical">GPS ≠ provincia</Text></div>
                  )}
                </IndexTable.Cell>
                <IndexTable.Cell>
                  {o.blocked ? (
                    <>
                      <Badge tone="critical">Bloqueado</Badge>
                      <div style={{ maxWidth: 260, whiteSpace: 'normal' }}>
                        <Text as="span" variant="bodySm" tone="critical">{o.blocked}</Text>
                      </div>
                    </>
                  ) : (
                  <Badge tone={
                    o.status === 'CONFIRMED' ? 'success'
                      : o.status === 'FAILED' ? 'critical'
                      : o.status === 'HELD' ? 'warning'
                      : o.status === 'REJECTED' ? 'critical'
                      : o.status === 'PENDING' ? 'attention' : undefined
                  }>
                    {o.status === 'CONFIRMED' ? 'En Shopify'
                      : o.status === 'FAILED' ? 'Con error'
                      : o.status === 'HELD' ? 'En revisión'
                      : o.status === 'REJECTED' ? 'Rechazado'
                      : o.status === 'PENDING' ? 'Enviando…' : o.status}
                  </Badge>
                  )}
                  {o.error && (
                    <div style={{ maxWidth: 220 }}>
                      <Text as="span" variant="bodySm" tone="critical" truncate>{o.error}</Text>
                    </div>
                  )}
                </IndexTable.Cell>
                <IndexTable.Cell>
                  {o.status === 'FAILED' && (
                    <Form method="post">
                      <input type="hidden" name="id" value={o.id} />
                      <IntentButton size="micro" variant="primary" intent="retry">
                        Reintentar
                      </IntentButton>
                    </Form>
                  )}
                  {o.canForce && (
                    <Form method="post">
                      <input type="hidden" name="id" value={o.id} />
                      <IntentButton size="micro" variant="secondary" intent="approve">
                        Crear el pedido igual
                      </IntentButton>
                    </Form>
                  )}
                  {o.status === 'HELD' && (
                    <Form method="post" style={{ display: 'flex', gap: 6 }}>
                      <input type="hidden" name="id" value={o.id} />
                      <IntentButton size="micro" variant="primary" intent="approve">
                        Aprobar
                      </IntentButton>
                      <IntentButton size="micro" tone="critical" variant="tertiary" intent="reject">
                        Rechazar
                      </IntentButton>
                      <IntentButton size="micro" tone="critical" variant="tertiary"
                        intent="reject" extra={{ blockPhone: '1' }}>
                        Rechazar y bloquear
                      </IntentButton>
                    </Form>
                  )}
                </IndexTable.Cell>
              </IndexTable.Row>
            ))}
          </IndexTable>
        </Tabs>
      </Card>
    </Page>
  );
}
