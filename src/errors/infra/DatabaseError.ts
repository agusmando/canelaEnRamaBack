export class DatabaseError extends Error {
  constructor(message = "Error de base de datos", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DatabaseError";
  }
}
