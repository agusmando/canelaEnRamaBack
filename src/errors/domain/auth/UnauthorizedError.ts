export class UnAuthorizedError extends Error {
  constructor() {
    super("Tu sesión expiró. Volvé a ingresar.");
    this.name = "UnAuthorizedError";
  }
}