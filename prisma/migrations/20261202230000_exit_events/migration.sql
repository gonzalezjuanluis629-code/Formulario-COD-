-- «Antes de irse»: oferta y encuesta al cerrar el formulario sin pedir (tabla nueva, no toca nada existente).
CREATE TABLE "ExitEvent" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "formId" TEXT,
    "sessionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT,
    "comment" TEXT,
    "product" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExitEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExitEvent_sessionId_kind_key" ON "ExitEvent"("sessionId", "kind");
CREATE INDEX "ExitEvent_shopId_kind_createdAt_idx" ON "ExitEvent"("shopId", "kind", "createdAt");

ALTER TABLE "ExitEvent" ADD CONSTRAINT "ExitEvent_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
