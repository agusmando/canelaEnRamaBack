-- Baja temporal (disabledAt) y eliminación lógica (deletedAt) de cuentas,
-- gestionadas desde el panel de usuarios.
ALTER TABLE "User" ADD COLUMN "disabledAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
