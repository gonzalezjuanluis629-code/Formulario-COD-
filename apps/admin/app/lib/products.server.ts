import { shopifyGraphql, shopToken } from './figui.server';

/** Nombre, precio actual (primera variante) y fotos en Shopify de unos productos. */
export async function productInfo(
  shop: { id: string; domain: string; accessTokenEnc: Uint8Array },
  admin: { graphql: (q: string, o?: { variables?: Record<string, unknown> }) => Promise<Response> } | null,
  ids: string[],
): Promise<Map<string, { title: string; priceCents: number | null; images: string[] }>> {
  const out = new Map<string, { title: string; priceCents: number | null; images: string[] }>();
  if (!ids.length) return out;
  const q = 'query($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id title variants(first: 1) { nodes { price } } images(first: 12) { nodes { url } } } } }';
  type Node = { id?: string; title?: string; variants?: { nodes: { price: string }[] }; images?: { nodes: { url: string }[] } } | null;
  try {
    let nodes: Node[];
    if (admin) nodes = ((await (await admin.graphql(q, { variables: { ids } })).json()) as { data: { nodes: Node[] } }).data.nodes;
    else nodes = (await shopifyGraphql<{ nodes: Node[] }>(shop.domain, await shopToken(shop.id, shop.accessTokenEnc), q, { ids })).nodes;
    for (const n of nodes) {
      if (!n?.id) continue;
      const price = n.variants?.nodes[0]?.price;
      out.set(n.id, {
        title: n.title ?? 'Producto', priceCents: price ? Math.round(parseFloat(price) * 100) : null,
        images: (n.images?.nodes ?? []).map((i) => i.url).filter((u) => /^https:\/\//.test(u)),
      });
    }
  } catch { /* sin precio en vivo: se muestra sin ejemplo */ }
  return out;
}
