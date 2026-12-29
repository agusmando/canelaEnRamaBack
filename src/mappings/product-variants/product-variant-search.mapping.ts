export const productVariantSearchQueryMapping = {
  ofuscatedId: { field: "id", type: "number" }, // Not supposed to be used directly
  ofuscatedProductId: { field: "product", type: "number" }, // Not supposed to be used directly
  ofuscatedProduct: { field: "product", type: "object", childField: "name", expand: ["Category", "offers"] },
  name: { field: "name", type: "string" },
  // Texto libre: cada palabra debe aparecer en el nombre de la variante o del producto
  search: { type: "textSearch", paths: [["name"], ["product", "name"]] },
  ofuscatedProfitMargin: { field: "profitMargin", type: "number" }, // Not supposed to be used directly
  ofuscatedMeasure: { field: "contentMeasure", type: "string" }, // Not supposed to be used directly
  ofuscatedPackagingOptions: { field: "packagingOptions", type: "string" }, // Not supposed to be used directly
  minPrice: { field: "price", operation: "gte", type: "numberRange" },
  maxPrice: { field: "price", operation: "lte", type: "numberRange" },
  active: { field: "active", type: "boolean" },
  roundingOption: { field: "roundingOption", type: "number" },
  currentStock: { field: "currentStock", type: "number" },
  stockThreshold: { field: "currentStock", operation: "gte", type: "numberRange" },
  maxStock: { field: "currentStock", operation: "lte", type: "numberRange" },
  // ?lowStock=true -> stockLow (columna generada: sin stock o bajo el umbral)
  lowStock: { field: "stockLow", type: "boolean" },
  ofuscatedComponentOf: {
    field: "isComponentOf",
    type: "relationArray",
    childField: "mixVariantId",
    expand: ["mixVariant"],
  },
  ofuscatedHasComponents: {
    field: "hasComponents",
    type: "relationArray",
    childField: "productVariantId",
    // componentProduct.product: la receta muestra "Producto · Variante"
    expand: ["componentProduct.product"],
  },
  ofuscatedOffer: {
    field: "offers",
    type: "relationArray",
    childField: "id",
  },
  ofuscatedImages: {
    field: "images",
    type: "relationArray",
    childField: "id",
  },
  ofuscatedstockThreshold: { field: "stockThreshold", type: "number" },
  availableWeb: { field: "availableWeb", type: "boolean" },
};
