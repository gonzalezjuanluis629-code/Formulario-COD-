-- Lista negra de Figui (teléfonos con hash): tabla nueva, no toca nada existente.
CREATE TABLE "FiguiBlockedPhone" (
    "shopId" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiguiBlockedPhone_pkey" PRIMARY KEY ("shopId","phoneHash")
);

ALTER TABLE "FiguiBlockedPhone" ADD CONSTRAINT "FiguiBlockedPhone_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
