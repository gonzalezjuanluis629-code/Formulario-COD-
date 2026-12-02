-- «Elige un regalo»: qué regalo eligió el cliente (solo se agrega una columna).
ALTER TABLE "ExitEvent" ADD COLUMN IF NOT EXISTS "gift" TEXT;
