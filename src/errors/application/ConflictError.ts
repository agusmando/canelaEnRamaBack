export class ConflictError extends Error {
  constructor(message = "La operación entra en conflicto con el estado actual") {
    super(message);
    this.name = "ConflictError";
  }
}
