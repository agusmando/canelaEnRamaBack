// errors/domain/product/ProductHasNoVariantsError.ts
export class ProductHasNoVariantsError extends Error {
  constructor() {
    super("El producto necesita al menos una variante");
    this.name = "ProductHasNoVariantsError";
  }
}
