export class ForbidenError extends Error {
  constructor(message = "No tenés permisos para realizar esta acción") {
    super(message);
    this.name = "ForbidenError";
  }
}
