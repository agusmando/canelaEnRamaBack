import { GenericRepositoryImpl } from "./generic.repository.js";
import { prismaCreateEntityBuilder } from "../utils/prismaCreateEntityBuilder.js";
import { productVariantCreateMapping } from "../mappings/product-variants/product-variant-create.mapping.js";
import { CreateProductVariantDto } from "../dto/product-variant/create-product-variant.dto.js";
import { ProductVariantDto } from "../dto/product-variant/product-variant.dto.js";
import { UpdateProductVariantDto } from "../dto/product-variant/update-product-variant.dto.js";
import { ImageService } from "../services/image.service.js";
import { translatePrismaError } from "../errors/infra/translatePrismaError.js";
import { ConflictError } from "../errors/application/ConflictError.js";

export class ProductVariantRepository extends GenericRepositoryImpl<
  ProductVariantDto,
  CreateProductVariantDto,
  UpdateProductVariantDto
> {
  protected imageService: ImageService;
  constructor() {
    super("productVariant");
    this.imageService = new ImageService();
  }

  async createVariant(
    data: CreateProductVariantDto,
    uploadedFiles?: any[],
    tx?: any,
  ) {
    const createData =
      Array.isArray(uploadedFiles) && uploadedFiles.length > 0
        ? { ...data, images: uploadedFiles }
        : data;
    return super.create(createData, tx);
  }

  async updateVariant(
    id: number,
    data: UpdateProductVariantDto,
    uploadedFiles?: any[],
    tx?: any,
  ) {
    const updateData =
      Array.isArray(uploadedFiles) && uploadedFiles.length > 0
        ? { ...data, images: uploadedFiles }
        : data;
    return super.update(id, updateData, tx);
  }

  /**
   * Arma el `create` anidado de variantes para crear un producto.
   * `uploadedFilesByField[idx]` son las imágenes de la variante idx.
   */
  async createBaseVariantQuery(
    variants: CreateProductVariantDto[],
    uploadedFilesByField?: any[],
  ): Promise<any[]> {
    return (variants ?? []).map((variant: any, idx: number) => {
      const basic = prismaCreateEntityBuilder(variant, productVariantCreateMapping);
      const files = uploadedFilesByField?.[idx];
      if (Array.isArray(files) && files.length > 0) {
        return { ...basic, ...this.imageService.createImageQuery(files) };
      }
      return basic;
    });
  }

  /**
   * Dependencias de mix activas donde estas variantes son componentes.
   * Las SP de stock solo miran Dependency.active: si la variante se desactiva,
   * el mix la seguiría consumiendo igual.
   */
  async findMixesUsingComponents(variantIds: number[], tx?: any) {
    const ids = [...new Set(variantIds.map(Number))].filter(Number.isInteger);
    if (!ids.length) return [];
    return (tx ?? this.prisma).dependency.findMany({
      where: { productVariantId: { in: ids }, active: true },
      select: {
        productVariantId: true,
        mixVariantId: true,
        componentProduct: {
          select: { name: true, product: { select: { name: true } } },
        },
        mixVariant: {
          select: { name: true, product: { select: { name: true } } },
        },
      },
    });
  }

  /**
   * Lanza ConflictError si alguna de las variantes es componente de una receta
   * de mix activa. Usar antes de cualquier baja (active=false) o cambio de
   * contentMeasure, que alterarían el significado de las cantidades de la receta.
   */
  async assertNotUsedInMixRecipe(
    variantIds: number[],
    tx?: any,
    reason: "deactivate" | "measure" = "deactivate",
  ) {
    const deps = await this.findMixesUsingComponents(variantIds, tx);
    if (!deps.length) return;

    const label = (v: any, fallback: string) => {
      const p = v?.product?.name;
      return p && p !== v?.name ? `${p} · ${v.name}` : v?.name ?? fallback;
    };
    const pairs: { component: string; mix: string }[] = deps.map((d: any) => ({
      component: label(d.componentProduct, `Variante #${d.productVariantId}`),
      mix: label(d.mixVariant, `Mix #${d.mixVariantId}`),
    }));
    const unique = [...new Map(pairs.map((p) => [JSON.stringify([p.component, p.mix]), p])).values()];

    if (unique.length === 1) {
      const { component, mix } = unique[0];
      if (reason === "measure") {
        throw new ConflictError(
          `No se puede cambiar la unidad de medida de «${component}»: es componente de la receta de «${mix}», ` +
            `donde la cantidad está expresada en la unidad actual. Primero tenés que quitarla o reemplazarla ` +
            `en la receta, cambiar la medida y volver a agregarla.`,
        );
      }
      throw new ConflictError(
        `No se puede dar de baja «${component}»: es componente de la receta de «${mix}». ` +
          `Primero tenés que quitarla o reemplazarla en la receta del mix y después volver a intentar.`,
      );
    }
    const shown = unique.slice(0, 3).map((p) => `«${p.component}» en «${p.mix}»`).join(", ");
    const extra = unique.length > 3 ? ` y ${unique.length - 3} más` : "";
    if (reason === "measure") {
      throw new ConflictError(
        `No se puede cambiar la unidad de medida: ${shown}${extra} son componentes de recetas de mix. ` +
          `Primero tenés que actualizar esas recetas y después volver a intentar.`,
      );
    }
    throw new ConflictError(
      `No se puede dar de baja: ${shown}${extra} son componentes de recetas de mix. ` +
        `Primero tenés que actualizar esas recetas y después volver a intentar.`,
    );
  }

  /** Activa, desactiva, agrega o elimina variantes de un producto en lote. */
  async handleVariantsUpdate(
    productId: number,
    activate?: number[],
    deactivate?: number[],
    addVariants?: CreateProductVariantDto[],
    removeVariants?: number[],
    tx?: any,
  ) {
    const model = this.model(tx);
    try {
      // Una variante que es componente de un mix no se puede apagar ni "eliminar"
      // (removeVariants también desactiva): el mix la seguiría consumiendo.
      const toDeactivate = [...(deactivate ?? []), ...(removeVariants ?? [])];
      if (toDeactivate.length) {
        await this.assertNotUsedInMixRecipe(toDeactivate, tx);
      }
      if (activate?.length) {
        await model.updateMany({
          where: { id: { in: activate.map(Number) }, productId },
          data: { active: true },
        });
      }
      if (deactivate?.length) {
        await model.updateMany({
          where: { id: { in: deactivate.map(Number) }, productId },
          data: { active: false },
        });
      }
      const created: any[] = [];
      for (const variant of addVariants ?? []) {
        created.push(
          await model.create({
            data: prismaCreateEntityBuilder(
              { ...variant, currentStock: 0, productId },
              productVariantCreateMapping,
            ),
          }),
        );
      }
      if (removeVariants?.length) {
        // Una variante con ventas/movimientos no se puede borrar: se desactiva.
        await model.updateMany({
          where: { id: { in: removeVariants.map(Number) }, productId },
          data: { active: false, availableWeb: false },
        });
      }
      return created;
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  /**
   * Saca un componente de la receta sin borrar la fila (Dependency.active=false).
   * Re-agregarlo funciona porque add_component_to_variant hace upsert con
   * active=true. Las SP de stock ya ignoran dependencias inactivas.
   */
  async deactivateComponent(mixVariantId: number, componentVariantId: number, tx?: any) {
    try {
      return await (tx ?? this.prisma).dependency.update({
        where: {
          mixVariantId_productVariantId: {
            mixVariantId: Number(mixVariantId),
            productVariantId: Number(componentVariantId),
          },
        },
        data: { active: false },
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  /**
   * ¿Poner `componentVariantId` como componente de `mixVariantId` crearía un
   * ciclo? Recorre las dependencias activas (componente → mixes que lo usan no;
   * mix → sus componentes) y verifica si el mix ya es componente transitivo
   * del componente.
   */
  async wouldCreateMixCycle(componentVariantId: number, mixVariantId: number, tx?: any): Promise<boolean> {
    const rows = await (tx ?? this.prisma).$queryRaw<{ exists: boolean }[]>`
      WITH RECURSIVE tree AS (
        SELECT d."productVariantId" AS vid
        FROM "Dependency" d
        WHERE d."mixVariantId" = ${Number(componentVariantId)} AND d.active = true
        UNION
        SELECT d."productVariantId"
        FROM "Dependency" d
        JOIN tree t ON d."mixVariantId" = t.vid
        WHERE d.active = true
      )
      SELECT EXISTS(SELECT 1 FROM tree WHERE vid = ${Number(mixVariantId)}) AS exists`;
    return !!rows?.[0]?.exists;
  }

  async updateComponentQuantity(
    mixVariantId: number,
    componentVariantId: number,
    quantity: number,
    tx?: any,
  ) {
    try {
      return await (tx ?? this.prisma).dependency.update({
        where: {
          mixVariantId_productVariantId: {
            mixVariantId: Number(mixVariantId),
            productVariantId: Number(componentVariantId),
          },
        },
        data: { quantity: Number(quantity) },
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  /** Variante con lo necesario para vender: producto, ofertas e imágenes. */
  async findForSale(id: number, tx?: any) {
    return (tx ?? this.prisma).productVariant.findUnique({
      where: { id: Number(id) },
      include: {
        product: { include: { offers: true } },
        offers: true,
        images: true,
      },
    });
  }
}
