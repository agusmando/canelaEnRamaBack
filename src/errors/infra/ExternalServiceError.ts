export class ExternalServiceError extends Error {
  constructor(serviceName: string, detail?: string) {
    // El detalle técnico solo se expone fuera de producción.
    const suffix = detail && process.env.NODE_ENV !== "production" ? `: ${detail}` : "";
    super(`No pudimos conectarnos con ${serviceName}${suffix}`);
    this.name = "ExternalServiceError";
  }
}
