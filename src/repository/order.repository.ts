import { GenericRepositoryImpl } from "./generic.repository.js";
import { OrderDto } from "../dto/order/order.dto.js";
import { CreateOrderDto } from "../dto/order/create-order.dto.js";
import { UpdateOrderDto } from "../dto/order/update-order.dto.js";
import { translatePrismaError } from "../errors/infra/translatePrismaError.js";

const ORDER_INCLUDE = {
  refunds: {
    orderBy: { createdAt: "asc" as const },
    select: { id: true, amount: true, status: true, reason: true, createdAt: true },
  },
  shipment: {
    include: { events: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] } },
  },
  orderItems: {
    orderBy: { id: "asc" as const },
    include: {
      productVariant: {
        select: {
          id: true,
          name: true,
          contentMeasure: true,
          packagingOptions: true,
          images: true,
          // Para "Volver a comprar" en la tienda: solo lo que sigue a la venta en la web
          active: true,
          availableWeb: true,
          product: { select: { id: true, name: true, active: true } },
        },
      },
    },
  },
};

export class OrderRepository extends GenericRepositoryImpl<
  OrderDto,
  CreateOrderDto,
  UpdateOrderDto
> {
  constructor() {
    super("order", { orderBy: { id: "desc" } });
  }

  async getOrder(id: number, tx?: any): Promise<any> {
    try {
      return await (tx ?? this.prisma).order.findUnique({
        where: { id: Number(id) },
        include: { user: true, ...ORDER_INCLUDE },
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  async listByUser(userSuperTokensId: string, page = 1, perPage = 10) {
    // Las ventas de mostrador quedan a nombre del empleado: no son sus pedidos
    const where = { userSuperTokensId, channel: "WEB" as const };
    const [totalElements, entityList] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        include: ORDER_INCLUDE,
        orderBy: { id: "desc" },
        take: perPage,
        skip: (page - 1) * perPage,
      }),
    ]);
    return { entityList, totalElements, currentPage: page, amountPerPage: perPage };
  }

  /** Total de órdenes creadas desde una fecha (incluye canceladas). */
  async countCreatedSince(since: Date) {
    return this.prisma.order.count({ where: { createdAt: { gte: since } } });
  }

  /**
   * Órdenes desde una fecha con lo mínimo para los agregados de estadísticas:
   * sin usuario, imágenes ni eventos de envío (el detalle completo pesa mucho
   * más y el dashboard ya no necesita las órdenes enteras).
   */
  async listForStats(since: Date, take = 10000) {
    return this.prisma.order.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { id: "asc" },
      take,
      select: {
        status: true,
        totalPrice: true,
        paymentType: true,
        channel: true,
        shippingMethod: true,
        shippingCost: true,
        shippingProvider: true,
        shippingZone: true,
        createdAt: true,
        shipment: { select: { method: true, zone: true } },
        orderItems: {
          select: {
            status: true,
            discountAppliedSnapshot: true,
            productNameSnapshot: true,
            variantNameSnapshot: true,
            productVariantId: true,
            quantity: true,
            selectedBulkOption: true,
            unitPriceSnapshot: true,
            productVariant: { select: { contentMeasure: true } },
          },
        },
      },
    });
  }

  async createOrder(
    data: Omit<CreateOrderDto, "orderItems"> & { orderItems: any[] },
    tx?: any,
  ) {
    try {
      const { orderItems, ...order } = data;
      return await (tx ?? this.prisma).order.create({
        data: { ...order, orderItems: { create: orderItems } },
        include: ORDER_INCLUDE,
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  /** Órdenes de Mercado Pago sin pagar creadas antes de `before` (para vencerlas). */
  async findUnpaidMercadoPagoOrders(before: Date) {
    return this.prisma.order.findMany({
      where: {
        paymentType: "MERCADOPAGO",
        status: "PENDING",
        paymentStatus: { in: ["PENDING", "REJECTED", "CANCELLED"] },
        createdAt: { lt: before },
      },
      select: { id: true },
      take: 100,
    });
  }

  async updateOrderFields(id: number, data: Record<string, any>, tx?: any) {
    try {
      return await (tx ?? this.prisma).order.update({
        where: { id: Number(id) },
        data,
        include: ORDER_INCLUDE,
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  async updateItem(itemId: number, data: Record<string, any>, tx?: any) {
    try {
      return await (tx ?? this.prisma).orderItem.update({
        where: { id: Number(itemId) },
        data,
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  /** Registra un reintegro de Mercado Pago (idempotente por mpRefundId). */
  async saveRefund(data: {
    orderId: number;
    paymentId: string;
    mpRefundId: string;
    amount: number;
    status: string;
    reason: string | null;
    createdBy: string | null;
  }) {
    try {
      return await this.prisma.refund.upsert({
        where: { mpRefundId: data.mpRefundId },
        update: { status: data.status },
        create: data,
      });
    } catch (error) {
      throw translatePrismaError(error);
    }
  }
}
