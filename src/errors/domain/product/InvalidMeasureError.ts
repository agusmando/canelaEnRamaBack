// errors/domain/product/ProductHasNoVariantsError.ts
export class InvalidMeasureError extends Error {
  constructor() {
    super("Unidad de medida inválida");
    this.name = "InvalidMeasureError";
  }
}
