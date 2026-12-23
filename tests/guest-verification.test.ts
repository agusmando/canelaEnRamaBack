import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

// sendMail no toca SMTP: el mock captura el HTML para poder extraer el código.
const sendMail = vi.fn(async () => true);
vi.mock("../src/config/mailer.js", () => ({
  sendMail: (...a: any[]) => sendMail(...a),
  emailLayout: ({ title, body }: any) => `<h1>${title}</h1>${body}`,
}));

const { GuestVerificationService } = await import("../src/services/guest-verification.service.js");

const hash = (email: string, code: string) =>
  createHash("sha256").update(`${email}:${code}`).digest("hex");

const sentCode = () => {
  const html = sendMail.mock.calls.at(-1)?.[0]?.html as string;
  return html.match(/letter-spacing:6px[^>]*>(\d{6})</)?.[1] ?? "";
};

describe("verificación de email para invitados", () => {
  let prisma: any;
  let service: InstanceType<typeof GuestVerificationService>;

  beforeEach(() => {
    sendMail.mockClear();
    prisma = {
      guestEmailVerification: {
        findFirst: vi.fn(async () => null),
        count: vi.fn(async () => 0),
        create: vi.fn(async () => ({})),
        update: vi.fn(async () => ({})),
        deleteMany: vi.fn(async () => ({ count: 0 })),
      },
    };
    service = new GuestVerificationService(prisma);
  });

  it("sendCode guarda el hash (nunca el código) y manda el mail", async () => {
    await service.sendCode("  Ana@Example.com ");

    const email = "ana@example.com";
    const create = prisma.guestEmailVerification.create.mock.calls[0][0];
    expect(create.data.email).toBe(email);
    expect(create.data.codeHash).toBe(hash(email, sentCode()));
    expect(create.data.codeHash).not.toContain(sentCode());
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: email }));
  });

  it("sendCode rechaza emails inválidos y respeta el cooldown de reenvío", async () => {
    await expect(service.sendCode("no-es-mail")).rejects.toThrow("email válido");

    prisma.guestEmailVerification.findFirst.mockResolvedValue({
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      codeHash: "x",
    });
    await expect(service.sendCode("ana@example.com")).rejects.toThrow("Esperá un minuto");
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("sendCode frena el abuso: tope por hora y fallo del mail", async () => {
    prisma.guestEmailVerification.count.mockResolvedValue(5);
    await expect(service.sendCode("ana@example.com")).rejects.toThrow("demasiados códigos");

    prisma.guestEmailVerification.count.mockResolvedValue(0);
    sendMail.mockResolvedValueOnce(false);
    await expect(service.sendCode("ana@example.com")).rejects.toThrow("No pudimos enviar el mail");
    expect(prisma.guestEmailVerification.deleteMany).toHaveBeenCalledWith({ where: { email: "ana@example.com" } });
  });

  it("assertCode acepta el código correcto y rechaza inválido/vencido/agotado", async () => {
    const email = "ana@example.com";
    const code = "123456";

    // Sin registro o vencido
    await expect(service.assertCode(email, code)).rejects.toThrow("venció o no existe");
    prisma.guestEmailVerification.findFirst.mockResolvedValue({
      id: 1,
      email,
      codeHash: hash(email, code),
      expiresAt: new Date(Date.now() - 1000),
      attempts: 0,
    });
    await expect(service.assertCode(email, code)).rejects.toThrow("venció o no existe");

    // Código incorrecto: suma intento y avisa
    prisma.guestEmailVerification.findFirst.mockResolvedValue({
      id: 1,
      email,
      codeHash: hash(email, "654321"),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
    });
    await expect(service.assertCode(email, code)).rejects.toThrow("no es correcto");
    expect(prisma.guestEmailVerification.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { attempts: { increment: 1 } },
    });

    // Demasiados intentos: invalida todo
    prisma.guestEmailVerification.findFirst.mockResolvedValue({
      id: 1,
      email,
      codeHash: hash(email, code),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 5,
    });
    await expect(service.assertCode(email, code)).rejects.toThrow("Demasiados intentos");
    expect(prisma.guestEmailVerification.deleteMany).toHaveBeenCalledWith({ where: { email } });

    // Correcto
    prisma.guestEmailVerification.findFirst.mockResolvedValue({
      id: 1,
      email,
      codeHash: hash(email, code),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
    });
    await expect(service.assertCode(email, code)).resolves.toBeUndefined();
    await expect(service.assertCode(email, "000000")).rejects.toThrow();
  });

  it("consume borra los códigos del email", async () => {
    await service.consume(" Ana@Example.com ");
    expect(prisma.guestEmailVerification.deleteMany).toHaveBeenCalledWith({ where: { email: "ana@example.com" } });
  });
});
