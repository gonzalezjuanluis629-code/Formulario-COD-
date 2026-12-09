-- Pedido abandonado: contacto que el cliente escribió sin enviar el pedido (tabla nueva, no toca nada existente).
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "formId" TEXT,
    "sessionId" TEXT NOT NULL,
    "dataEnc" BYTEA NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "product" TEXT,
    "variantId" TEXT,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "totalCents" INTEGER,
    "currency" TEXT,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Lead_sessionId_key" ON "Lead"("sessionId");
CREATE INDEX "Lead_shopId_updatedAt_idx" ON "Lead"("shopId", "updatedAt");
CREATE INDEX "Lead_createdAt_idx" ON "Lead"("createdAt");

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
