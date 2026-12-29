import { catalogSearch } from "./catalog-search.service.js";
import { CreateProductVariantDto } from "../dto/product-variant/create-product-variant.dto.js";
import { ProductVariantDto } from "../dto/product-variant/product-variant.dto.js";
import { UpdateProductVariantDto } from "../dto/product-variant/update-product-variant.dto.js";
import { GenericServiceImpl } from "./generic-impl.service.js";
import { ProductVariantRepository } from "../repository/product-variant.repository.js";
import { StockMovementRepository } from "../repository/stockMovement.repository.js";
import { NotFoundError } from "../errors/application/NotFoundError.js";
import { ValidationError } from "../errors/application/ValidationError.js";
import { ConflictError } from "../errors/application/ConflictError.js";
import { ImageService } from "./image.service.js";

type ComponentInput = { productVariantId: number; quantity: number };

const toNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

/** Con multipart/form-data los arrays/objetos pueden llegar como string JSON. */
const parseJsonField = <T>(value: T | string | undefined): T | undefined => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new ValidationError("JSON inválido en un campo del formulario");
  }
};

const parseArrayField = <T>(value: T[] | string | undefined, field: string): T[] | undefined => {
  const parsed = parseJsonField<T[] | undefined>(value as any);
  if (parsed !== undefined && !Array.isArray(parsed)) {
    throw new ValidationError(`${field} debe ser una lista`);
  }
  return parsed;
};

export class ProductVariantService extends GenericServiceImpl<
  ProductVariantDto,
  CreateProductVariantDto,
  UpdateProductVariantDto
> {
  readonly productVariantRepository: ProductVariantRepository;
  readonly stockRepository: StockMovementRepository;
  readonly imageService: ImageService;

  constructor(
    productVariantRepository = new ProductVariantRepository(),
    stockRepository = new StockMovementRepository(),
    imageService = new ImageService(),
  ) {
    super(productVariantRepository);
    this.productVariantRepository = productVariantRepository;
    this.stockRepository = stockRepository;
    this.imageService = imageService;
  }

  /**
   * Listado. Con `?q=` busca como la tienda (sin acentos, todas las palabras en
   * cualquier orden, ordenado por relevancia); el resto de los filtros se suma.
   */
  async getListedElements(filters: any, paginate = false, currentPage = 1, amountPerPage = 10, detalle = false) {
    const q = String(filters?.q ?? "").trim();
    if (!q) return super.getListedElements(filters, paginate, currentPage, amountPerPage, detalle);
    const { q: _q, ...rest } = filters;
    const ids = await catalogSearch.variantIds(q);
    return this.repository.searchRanked(rest, ids, paginate, currentPage, amountPerPage, detalle);
  }

  /**
   * Crea una variante. El stock inicial NO se escribe directo: se crea en 0 y
   * se registra un movimiento IN (o una producción si es un mix).
   */
  async createVariant(
    createData: CreateProductVariantDto,
    uploadedFiles: any[],
  ): Promise<ProductVariantDto> {
    try {
      if (!createData || !toNumber(createData.productId)) {
        throw new ValidationError("productId es requerido");
      }
      if (!createData.name) {
        throw new ValidationError("name es requerido");
      }

      const initialStock = toNumber(createData.currentStock) ?? 0;

      return await this.productVariantRepository.withTransaction(async (tx) => {
        const created: any = await this.productVariantRepository.createVariant(
          { ...createData, currentStock: 0 },
          uploadedFiles,
          tx,
        );
        const isMix = (created.hasComponents?.length ?? 0) > 0;

        if (isMix) {
          await this.stockRepository.recalculateMixPrice(created.id, tx);
        }
        if (initialStock > 0) {
          if (isMix) {
            await this.stockRepository.processMixProduction(created.id, initialStock, tx);
          } else {
            await this.stockRepository.createStockMovement(created.id, initialStock, "IN", tx, null, "Stock inicial");
          }
        }
        return this.productVariantRepository.getById(created.id, tx);
      });
    } catch (error) {
      await this.imageService.abortImageUpload(uploadedFiles);
      throw error;
    }
  }

  /**
   * Actualiza una variante.
   *   - currentStock:   valor ABSOLUTO (inventario). Registra ADJUSTMENT por la diferencia.
   *   - stockIncrement: delta. Positivo en un mix = producir (consume componentes).
   *   - price / profitMargin: recalcula en cascada los mixes que usan esta variante.
   *   - add/edit/removeComponents: modifica la receta y recalcula el precio del mix.
   */
  /** Una variante componente de un mix no se puede dar de baja. */
  async deactivate(id: number): Promise<ProductVariantDto> {
    await this.productVariantRepository.assertNotUsedInMixRecipe([id]);
    return super.deactivate(id);
  }

  async updateVariant(
    id: number,
    data: UpdateProductVariantDto,
    uploadedFiles: any[],
  ): Promise<ProductVariantDto> {
    let removedPublicIds: string[] = [];
    try {
      if (!id) throw new NotFoundError();
      if (!data) throw new ValidationError("body vacío");
      // active=false también llega por PUT: misma regla que el DELETE /active
      if (data.active === false) {
        await this.productVariantRepository.assertNotUsedInMixRecipe([id]);
      }
      // Cambiar KG↔unidad altera el significado de las cantidades de la receta:
      // si es componente de un mix, hay que actualizar la receta primero.
      if (data.contentMeasure !== undefined) {
        const current: any = await this.productVariantRepository.getById(id);
        if (current && current.contentMeasure !== data.contentMeasure) {
          await this.productVariantRepository.assertNotUsedInMixRecipe([id], undefined, "measure");
        }
      }

      // multipart/form-data: los campos de receta e imágenes pueden venir como JSON string.
      data.removeImages = parseArrayField(data.removeImages, "removeImages");
      data.addComponents = parseArrayField(data.addComponents, "addComponents");
      data.removeComponents = parseArrayField(data.removeComponents, "removeComponents");
      data.editComponents = parseArrayField(data.editComponents, "editComponents");

      const result = await this.productVariantRepository.withTransaction(async (tx) => {
        const updated: any = await this.productVariantRepository.updateVariant(
          id,
          data,
          uploadedFiles,
          tx,
        );
        if (!updated) throw new NotFoundError();

        // 1. Receta del mix
        const recipeChanged = await this.applyComponentChanges(id, data, tx);

        // 2. Precio: si cambió el costo/margen o la receta, recalcular mixes que me usan
        const priceChanged =
          data.price !== undefined || data.profitMargin !== undefined || recipeChanged;
        if (priceChanged) {
          await this.stockRepository.recalculateMixesUsingComponent(id, tx);
        }

        // 3. Stock
        await this.applyStockChange(id, data, (updated.hasComponents?.length ?? 0) > 0, tx);

        // 4. Imágenes a eliminar (solo DB; Cloudinary después del commit)
        removedPublicIds = await this.imageService.removeImagesDb(data.removeImages, id, tx);

        return this.productVariantRepository.getById(id, tx);
      });

      await this.imageService.deleteFromCloudinary(removedPublicIds);
      return result;
    } catch (error) {
      await this.imageService.abortImageUpload(uploadedFiles);
      throw error;
    }
  }

  async adjustStock(
    id: number,
    data: { currentStock?: unknown; stockIncrement?: unknown },
  ): Promise<ProductVariantDto> {
    if (!Number.isInteger(id) || id <= 0) throw new NotFoundError();
    if (!data || (data.currentStock === undefined) === (data.stockIncrement === undefined)) {
      throw new ValidationError("Enviar currentStock o stockIncrement, no ambos");
    }

    return this.productVariantRepository.withTransaction(async (tx) => {
      const variant: any = await this.productVariantRepository.getById(id, tx);
      if (!variant) throw new NotFoundError();

      if (data.currentStock !== undefined) {
        const target = Number(data.currentStock);
        if (!Number.isInteger(target) || target < 0) {
          throw new ValidationError("currentStock debe ser un entero mayor o igual a 0");
        }
        await this.stockRepository.setStockLevel(id, target, tx);
        const mv = await tx.stockMovement.findFirst({
          where: { productVariantId: id },
          orderBy: { id: "desc" },
          select: { id: true },
        });
        if (mv) await tx.stockMovement.update({ where: { id: mv.id }, data: { note: "Ajuste manual de stock" } });
      } else {
        const increment = Number(data.stockIncrement);
        if (!Number.isInteger(increment) || increment === 0) {
          throw new ValidationError("stockIncrement debe ser un entero distinto de 0");
        }
        const isMix = (variant.hasComponents?.length ?? 0) > 0;
        if (increment > 0 && isMix) {
          await this.stockRepository.processMixProduction(id, increment, tx);
        } else {
          await this.stockRepository.createStockMovement(
            id,
            increment,
            increment < 0 ? "OUT" : "IN",
            tx,
            null,
            "Ajuste manual de stock",
          );
        }
      }
      return this.productVariantRepository.getById(id, tx);
    });
  }

  /** Aplica cambios de receta. Devuelve true si hubo cambios. */
  private async applyComponentChanges(
    mixVariantId: number,
    data: UpdateProductVariantDto,
    tx: any,
  ): Promise<boolean> {
    const remove = data.removeComponents ?? [];
    const edit = (data.editComponents ?? []) as ComponentInput[];
    const add = (data.addComponents ?? []) as ComponentInput[];
    if (!remove.length && !edit.length && !add.length) return false;

    for (const c of remove) {
      await this.productVariantRepository.deactivateComponent(mixVariantId, c.productVariantId, tx);
    }
    for (const c of edit) {
      if (!(Number(c.quantity) > 0)) {
        throw new ValidationError("La cantidad de un componente debe ser mayor a 0");
      }
      await this.productVariantRepository.updateComponentQuantity(
        mixVariantId,
        c.productVariantId,
        c.quantity,
        tx,
      );
    }
    for (const c of add) {
      if (await this.productVariantRepository.wouldCreateMixCycle(c.productVariantId, mixVariantId, tx)) {
        throw await this.mixCycleError(c.productVariantId, mixVariantId, tx);
      }
      await this.stockRepository.addComponentToVariant(
        c.productVariantId,
        mixVariantId,
        c.quantity,
        tx,
      );
    }
    await this.stockRepository.recalculateMixPrice(mixVariantId, tx);
    return true;
  }

  /** Error legible para un ciclo de mixes (componente que ya contiene al mix). */
  private async mixCycleError(componentVariantId: number, mixVariantId: number, tx: any) {
    const rows: any[] = await tx.productVariant.findMany({
      where: { id: { in: [componentVariantId, mixVariantId] } },
      select: { id: true, name: true, product: { select: { name: true } } },
    });
    const label = (id: number) => {
      const v = rows.find((r) => r.id === id);
      if (!v) return `Variante #${id}`;
      return v.product?.name && v.product.name !== v.name ? `${v.product.name} · ${v.name}` : v.name;
    };
    return new ConflictError(
      `No se puede agregar «${label(componentVariantId)}» a la receta de «${label(mixVariantId)}»: ` +
        `crearía una dependencia circular entre mixes.`,
    );
  }

  /** Variante lista para vender (con producto, ofertas e imágenes). */
  async findForSale(id: number, tx?: any) {
    return this.productVariantRepository.findForSale(id, tx);
  }

  private async applyStockChange(id: number, data: any, isMix: boolean, tx: any) {
    const targetStock = toNumber(data.currentStock);
    const increment = toNumber(data.stockIncrement);
    if (targetStock !== undefined && increment !== undefined) {
      throw new ValidationError("Enviar currentStock o stockIncrement, no ambos");
    }
    if (targetStock !== undefined) {
      await this.stockRepository.setStockLevel(id, targetStock, tx);
      // La SP genera el ADJUSTMENT sin nota: se la agregamos al movimiento recién creado.
      const mv = await tx.stockMovement.findFirst({
        where: { productVariantId: id },
        orderBy: { id: "desc" },
        select: { id: true },
      });
      if (mv) await tx.stockMovement.update({ where: { id: mv.id }, data: { note: "Ajuste manual de stock" } });
    } else if (increment) {
      if (increment > 0 && isMix) {
        await this.stockRepository.processMixProduction(id, increment, tx);
      } else {
        await this.stockRepository.createStockMovement(
          id,
          increment,
          increment < 0 ? "OUT" : "IN",
          tx,
          null,
          "Ajuste manual de stock",
        );
      }
    }
  }
}
