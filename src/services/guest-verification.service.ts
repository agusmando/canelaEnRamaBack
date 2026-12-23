import { createHash, randomInt } from "node:crypto";
import { prisma as sharedPrisma } from "../config/prisma/client.js";
import { emailLayout, sendMail } from "../config/mailer.js";
import { ValidationError } from "../errors/application/ValidationError.js";
import { getLogger } from "../config/logger.js";

const log = getLogger("guest-verification");

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_CODES_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const codeHash = (email: string, code: string) =>
  createHash("sha256").update(`${email}:${code}`).digest("hex");

/**
 * Verificación de email para el checkout de invitado. El invitado pide un
 * código de 6 dígitos por mail (POST /order/guest/code) y lo presenta al
 * crear el pedido (POST /order/guest). Así nadie puede crear pedidos —y
 * disparar mails— a nombre de un email ajeno sin acceso a esa casilla.
 *
 * En la base solo queda el hash del código, con vencimiento, tope de
 * intentos y límites de envío por email.
 */
export class GuestVerificationService {
  constructor(private readonly prisma: any = sharedPrisma) {}

  /** Manda un código nuevo al email. Errores de validación son para el cliente. */
  async sendCode(rawEmail: string) {
    const email = String(rawEmail ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new ValidationError("Ingresá un email válido");

    const now = Date.now();
    const hourAgo = new Date(now - 60 * 60 * 1000);
    const [last, recent] = await Promise.all([
      this.prisma.guestEmailVerification.findFirst({
        where: { email },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.guestEmailVerification.count({ where: { email, createdAt: { gte: hourAgo } } }),
    ]);
    if (last && now - new Date(last.createdAt).getTime() < RESEND_COOLDOWN_MS) {
      throw new ValidationError("Ya te enviamos un código. Esperá un minuto para pedir otro.");
    }
    if (recent >= MAX_CODES_PER_HOUR) {
      throw new ValidationError("Pediste demasiados códigos para este email. Probá más tarde o iniciá sesión.");
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    // Un solo código vigente por email: el anterior queda invalidado.
    await this.prisma.guestEmailVerification.deleteMany({ where: { email } });
    await this.prisma.guestEmailVerification.create({
      data: { email, codeHash: codeHash(email, code), expiresAt: new Date(now + CODE_TTL_MS) },
    });

    const sent = await sendMail({
      to: email,
      subject: "Tu código para confirmar la compra · Canela en Rama",
      html: emailLayout({
        title: "Confirmá tu email",
        body:
          `<p style="margin:0 0 16px;font-size:15px;line-height:1.5">Para terminar tu compra como invitado, ingresá este código en la tienda:</p>` +
          `<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:6px;text-align:center">${code}</p>` +
          `<p style="margin:0;font-size:13px;color:#666">Vence en 10 minutos. Si no fuiste vos, ignorá este mail: nadie puede comprar a tu nombre sin el código.</p>`,
      }),
    });
    if (!sent) {
      // Sin canal de mail no hay forma de verificar: mejor fallar que dejar pasar.
      await this.prisma.guestEmailVerification.deleteMany({ where: { email } });
      throw new ValidationError("No pudimos enviar el mail. Probá de nuevo en unos minutos.");
    }
    log.info({ event: "guest_code_sent" }, "Código de invitado enviado");
    return { sent: true };
  }

  /**
   * Valida el código sin consumirlo: si la creación del pedido falla después
   * (p. ej. falta stock) el cliente no tiene que pedir otro. `consume` lo
   * borra cuando el pedido ya quedó creado.
   */
  async assertCode(rawEmail: string, rawCode: string) {
    const email = String(rawEmail ?? "").trim().toLowerCase();
    const code = String(rawCode ?? "").trim();
    const record = await this.prisma.guestEmailVerification.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
    if (!record || record.expiresAt.getTime() < Date.now()) {
      throw new ValidationError("El código venció o no existe. Pedí uno nuevo.");
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      await this.prisma.guestEmailVerification.deleteMany({ where: { email } });
      throw new ValidationError("Demasiados intentos. Pedí un código nuevo.");
    }
    if (codeHash(email, code) !== record.codeHash) {
      await this.prisma.guestEmailVerification.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      throw new ValidationError("El código no es correcto.");
    }
  }

  /** Invalida los códigos del email una vez que el pedido se creó. */
  async consume(rawEmail: string) {
    const email = String(rawEmail ?? "").trim().toLowerCase();
    await this.prisma.guestEmailVerification.deleteMany({ where: { email } });
  }
}
