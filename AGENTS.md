# Canela en Rama — Backend

API Express + Prisma + SuperTokens. Ver también `../canelaEnRamaWeb` (tienda) y `../ecommerceDashboard` (panel staff).

## Comandos

- `npm run dev` — tsx watch en :8080 (usa `.env` → base de **prod**)
- `npm run dev:dev` — tsx watch en :8080 con `.env.dev` (DOTENV_CONFIG_PATH): Supabase dev + core SuperTokens dev + URLs localhost. Es el entorno seguro para desarrollar.
- `npm test` — vitest (tests en `tests/`)
- `npm run typecheck` / `npx tsc --noEmit`
- `npx prisma migrate deploy` — aplica migraciones (en Render corre en pre-deploy)
- `npx prisma generate` — regenerar cliente tras tocar `schema.prisma`

## Seguridad — cosas a tener en cuenta

- **Base de datos**: `DATABASE_URL`/`DIRECT_URL` del `.env` local apuntan a la base **remota de producción**. Un `migrate deploy` local aplica migraciones en prod. Regla: nunca correr migraciones contra esa URL desde la máquina de desarrollo; usar `npm run dev:dev` (apunta a la base dev de Supabase) o un `.env` separado. Al tocar `schema.prisma`, validar el SQL de la migración antes de deployar. Para migraciones contra dev: `set -a; . ./.env.dev; set +a; npx prisma migrate dev`.
- **Cuentas de usuario**: `User.disabledAt` (baja temporal) y `User.deletedAt` (baja lógica) las gestiona `UserService` desde el panel (`users.manage`). `auth.middleware` corta con 403 todo request con sesión de una cuenta bloqueada; las rutas `optionalSession` (catálogo público) siguen abiertas. Al eliminar se borra el usuario de SuperTokens y se anonimiza la fila, que queda como tombstone: `Order`/`Review` referencian `userSuperTokensId`, así que no borrar la fila física.
- **Rate limiting**: `src/middleware/security.ts` tiene limiters en memoria por IP (auth 20/15min, writes 120/10min, API 600/min). Correcto para UNA instancia (Render); si se escala a varias hay que moverlos a un store compartido (Redis) o cada instancia cuenta por separado.
- **Webhooks de Mercado Pago**: firma HMAC obligatoria en producción (`MP_WEBHOOK_SECRET`); el pago siempre se re-consulta a la API de MP, nunca se confía en la notificación. `applyPayment` es idempotente y maneja pagos duplicados/fuera de término (`paid_after_cancel`, `amount_mismatch` quedan para revisión manual).
- **Stock**: `placeOrder` bloquea las variantes con `stockRepository.lockVariants` dentro de la transacción — no quitar ese lock o hay sobreventa. `computeFulfillment` ajusta cantidades al stock y marca `OUT_OF_STOCK`/`PARTIALLY_RETURNED`.
- **Uploads**: `fileUploader` valida mimetype declarado, tamaño y magic bytes del contenido (`src/utils/imageSignature.ts`) antes de subir a Cloudinary. SVG está excluido a propósito (XSS).
- **Colores de banner**: `backgroundColor`/`textColor` se validan con regex `CSS_COLOR` (sin `;` ni `url()`) — mantener esa validación si se agregan campos de estilo nuevos.
- **Reintegros MP**: idempotency key por orden+monto; `refundFullOrder` y `refund` ya manejan duplicados. No saltear el `FOR UPDATE` del pedido.
- **Dependencias**: correr `npm audit` periódicamente; preferir versiones publicadas hace +7 días.
- **Logs**: no loguear tokens, `MP_ACCESS_TOKEN`, emails de clientes ni datos de pago completos.

## Mixes (productos con receta)

- `Dependency` une `mixVariantId` (el mix) con `productVariantId` (componente) y `quantity` (gramos si el componente es `KG`, unidades si no). `active=false` es la baja lógica del componente en la receta; re-agregarlo lo reactiva (upsert de `add_component_to_variant`). Las SP de stock solo consideran dependencias `active=true`.
- **`availableWeb=false` es la forma correcta de que un componente no se venda suelto pero sí se use en mixes.** No usar `active=false` para eso: la baja está bloqueada cuando la variante figura en una receta y, además, el mix no valida componentes al vender (el stock del mix es propio, se carga produciendo con `stockIncrement>0` → `process_mix_production`).
- No se puede dar de baja (`active=false`) una variante que sea componente de una receta activa ni cambiarle `contentMeasure` (altera el significado de las cantidades de la receta): `ProductVariantRepository.assertNotUsedInMixRecipe` responde 409 con la receta a actualizar. Cubre DELETE/PUT de variante y producto, `deactivateVariants`/`removeVariants` y `updateVariant`.
- No se pueden crear ciclos entre mixes (A contiene B y B contiene A): `wouldCreateMixCycle` + `mixCycleError` en `ProductVariantService`. Los mixes de mixes sí están permitidos: el sub-mix se consume como stock propio y el precio se recalcula en cascada (máx. profundidad 5).
- El precio del mix es la suma del precio de venta de cada componente (`price*(1+profitMargin)`); **ignora ofertas** de componentes. Se recalcula en cascada al cambiar precio/margen/receta de un componente.

## Convenciones

- Errores de dominio en `src/errors/` (`ValidationError`, `ConflictError`, `NotFoundError`, `BadRequestError`, `ExternalServiceError`).
- Tests con vitest + mocks; `tests/order-mail.test.ts` cubre los mails de pedido.
- Migraciones en `src/config/prisma/migrations/<timestamp>_<nombre>/migration.sql`.
