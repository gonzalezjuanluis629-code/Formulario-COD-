-- Probabilidad de entrega por nivel (baja, media, poco historial): columna nueva con valor por defecto. No toca nada existente.
ALTER TABLE "FiguiLowDeliveryPhone" ADD COLUMN "level" TEXT NOT NULL DEFAULT 'LOW';
