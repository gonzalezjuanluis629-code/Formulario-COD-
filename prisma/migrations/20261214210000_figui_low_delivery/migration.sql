-- Baja probabilidad de entrega (Figui): tabla nueva y dos columnas nuevas opcionales. No toca nada existente.
CREATE TABLE "FiguiLowDeliveryPhone" (
    "shopId" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiguiLowDeliveryPhone_pkey" PRIMARY KEY ("shopId","phoneHash")
);

ALTER TABLE "FiguiLowDeliveryPhone" ADD CONSTRAINT "FiguiLowDeliveryPhone_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Lead" ADD COLUMN "blockedAt" TIMESTAMP(3);
ALTER TABLE "Lead" ADD COLUMN "blockedReason" TEXT;
