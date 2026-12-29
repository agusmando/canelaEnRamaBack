import { ProductVariantDto } from "../../dto/product-variant/product-variant.dto.js";
import { OfferDto } from "../../dto/offer/offer.dto.js";
import { computeFinalPrice } from "../../utils/pricing.js";
import { PricingService } from "../../services/pricing.service.js";

const pricing = new PricingService();

/**
 * Agrega a la variante su precio de venta (`finalPrice`) y, si las ofertas
 * vinieron incluidas en la consulta, la oferta vigente (`activeOffer`) y el
 * precio con descuento por kg/u (`offerPrice`).
 * @param productOffers ofertas del producto padre (cuando la variante viene dentro del producto)
 */
export const productVariantPostProcessingMapping = (
  variant: ProductVariantDto,
  productOffers?: OfferDto[],
): ProductVariantDto => {
  if (!variant) return variant;
  const v: any = variant;
  // Las dependencias inactivas (componentes dados de baja de la receta) no se
  // exponen: hasComponents/isComponentOf reflejan solo la receta vigente.
  const activeDeps = (list: any) =>
    Array.isArray(list) ? list.filter((d: any) => d?.active !== false) : list;
  const src: any = {
    ...v,
    hasComponents: activeDeps(v.hasComponents),
    isComponentOf: activeDeps(v.isComponentOf),
  };
  const finalPrice = computeFinalPrice(src);
  // Productor local: la variante manda; si no lo define, el producto (si vino incluido)
  const local = src.isLocal ?? (src.product ? !!src.product.isLocal : undefined);
  const extra = local === undefined ? {} : { local };
  const offersLoaded = Array.isArray(src.offers) || Array.isArray(productOffers) || Array.isArray(src.product?.offers);
  if (!offersLoaded) return { ...src, finalPrice, ...extra } as any;
  return { ...src, finalPrice, ...extra, ...pricing.variantOffer(src, productOffers) } as any;
};
