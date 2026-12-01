// errors/domain/product/ProductHasNoVariantsError.ts
export class ProductHasNoCategoryError extends Error {
  constructor() {
    super("El producto necesita al menos una categoría");
    this.name = "ProductHasNoCategoryError";
  }
}
