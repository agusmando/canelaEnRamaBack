import { beforeEach, describe, expect, it, vi } from "vitest";

// Nada sale a la red ni a la base: repositorios y mails simulados.
const notify = vi.fn();
vi.mock("../src/services/order-mail.service.js", () => ({ orderMails: { notify: (...a: any[]) => notify(...a) } }));

const { OrderService } = await import("../src/services/order.service.js");
const { ShipmentService } = await import("../src/services/shipment.service.js");

const staff = { userId: "staff-1", isStaff: true, permissions: ["orders.manage"] } as any;

const guestOrder = (over: any = {}) => ({
  id: 7,
  status: "PENDING",
  channel: "WEB",
  userSuperTokensId: "guest:abc123",
  shippingMethod: "PICKUP",
  paymentStatus: "PENDING",
  paymentType: "CASH",
  totalPrice: 100,
  estimatedReadyAt: null,
  orderItems: [
    {
      id: 1,
      productVariantId: 1,
      quantity: 1,
      status: "FULFILLED",
      selectedBulkOption: null,
      awaitingStockAt: null,
    },
  ],
  shipment: { id: 3, orderId: 7, method: "PICKUP", status: "PENDING", shippedAt: null, deliveredAt: null },
  ...over,
});

describe("seguimiento público de pedidos de invitado", () => {
  let order: any;
  let shipmentCalls: any[];
  let orderCalls: any[];
  let orderService: any;

  beforeEach(() => {
    notify.mockReset();
    shipmentCalls = [];
    orderCalls = [];
    order = guestOrder();

    const orderRepo = {
      withTransaction: (cb: any) => cb({}),
      getOrder: vi.fn(async () => order),
      updateOrderFields: vi.fn(async (_id: number, fields: any) => {
        orderCalls.push(fields);
        return { ...order, ...fields };
      }),
    };
    const shipmentRepo = {
      lockOrder: vi.fn(async () => {}),
      getById: vi.fn(async () => ({ ...order.shipment, orderId: order.id })),
      updateShipment: vi.fn(async (_id: number, fields: any, event: any) => {
        shipmentCalls.push({ fields, event });
        return {};
      }),
    };
    const pricing = { lineTotal: () => 100 };

    orderService = new OrderService(
      orderRepo as any,
      {} as any,
      {} as any,
      pricing as any,
      {} as any,
      shipmentRepo as any,
      {} as any,
      {} as any,
    );
  });

  it("al pasar a PROCESSING el envío de retiro avanza a PREPARING", async () => {
    await orderService.updateOrder(7, { status: "PROCESSING" } as any, staff);

    expect(shipmentCalls).toHaveLength(1);
    expect(shipmentCalls[0].fields).toMatchObject({ status: "PREPARING" });
    expect(shipmentCalls[0].event).toMatchObject({ status: "PREPARING" });
    expect(orderCalls.at(-1)).toMatchObject({ status: "PROCESSING" });
  });

  it("un salto directo PROCESSING → DELIVERED completa el camino del retiro", async () => {
    order.status = "PROCESSING";
    order.shipment.status = "PREPARING";

    await orderService.updateOrder(7, { status: "DELIVERED" } as any, staff);

    expect(shipmentCalls.map((c) => c.fields.status)).toEqual(["READY_FOR_PICKUP", "DELIVERED"]);
    expect(shipmentCalls[0].fields.shippedAt).toBeInstanceOf(Date);
    expect(shipmentCalls[1].fields.deliveredAt).toBeInstanceOf(Date);
    expect(notify).toHaveBeenCalledWith("delivered", 7, { itemIds: [] });
  });

  it("no toca envíos a domicilio al cambiar el estado de la orden", async () => {
    order.status = "PROCESSING";
    order.shippingMethod = "DELIVERY";
    order.shipment = { id: 3, orderId: 7, method: "DELIVERY", status: "PREPARING", shippedAt: null, deliveredAt: null };

    await orderService.updateOrder(7, { status: "SHIPPED" } as any, staff);

    expect(shipmentCalls).toHaveLength(0);
  });
});

describe("cancelación pública del pedido de invitado", () => {
  let order: any;
  let shipmentCalls: any[];
  let orderCalls: any[];
  let orderService: any;

  beforeEach(() => {
    notify.mockReset();
    shipmentCalls = [];
    orderCalls = [];
    order = guestOrder();

    const orderRepo = {
      withTransaction: (cb: any) => cb({}),
      getOrder: vi.fn(async () => order),
      updateOrderFields: vi.fn(async (_id: number, fields: any) => {
        orderCalls.push(fields);
        return { ...order, ...fields, id: order.id, status: fields.status ?? order.status };
      }),
      updateItem: vi.fn(async () => ({})),
    };
    const stockRepo = { createStockMovement: vi.fn(async () => ({})) };
    const shipmentRepo = {
      lockOrder: vi.fn(async () => {}),
      getById: vi.fn(async () => ({ ...order.shipment, orderId: order.id })),
      updateShipment: vi.fn(async (_id: number, fields: any, event: any) => {
        shipmentCalls.push({ fields, event });
        return {};
      }),
      // ORDER_SUMMARY del repositorio: solo lo mínimo para autorizar la cancelación.
      findByTrackingCode: vi.fn(async (code: string) =>
        code === "CER-ABC123"
          ? {
              id: 3,
              orderId: order.id,
              order: { id: order.id, status: order.status, userSuperTokensId: order.userSuperTokensId },
            }
          : null,
      ),
    };
    const pricing = { lineTotal: () => 100 };

    orderService = new OrderService(
      orderRepo as any,
      {} as any,
      stockRepo as any,
      pricing as any,
      {} as any,
      shipmentRepo as any,
      {} as any,
      {} as any,
    );
  });

  it("cancela la orden por código de seguimiento, repone stock y avisa por mail", async () => {
    const res = await orderService.cancelGuestOrder("cer-abc123");

    expect(res).toEqual({ orderId: 7, status: "CANCELLED" });
    expect(orderCalls.at(-1)).toMatchObject({ status: "CANCELLED" });
    expect(shipmentCalls.at(-1)?.fields.status).toBe("CANCELLED");
    expect(notify).toHaveBeenCalledWith("cancelled", 7, { itemIds: [] });
  });

  it("no cancela pedidos de clientes con cuenta", async () => {
    order.userSuperTokensId = "user-real-1";
    await expect(orderService.cancelGuestOrder("CER-ABC123")).rejects.toThrow(/desde tu cuenta/);
    expect(orderCalls).toHaveLength(0);
  });

  it("no cancela cuando la orden ya está en preparación", async () => {
    order.status = "PROCESSING";
    await expect(orderService.cancelGuestOrder("CER-ABC123")).rejects.toThrow(/en preparación/);
    expect(orderCalls).toHaveLength(0);
  });

  it("código inexistente → 404", async () => {
    await expect(orderService.cancelGuestOrder("CER-NOPE")).rejects.toThrow(/No encontramos/);
  });
});

describe("eventos de envío sobre la orden", () => {
  let shipment: any;
  let orderCalls: any[];
  let shipmentService: any;

  beforeEach(() => {
    notify.mockReset();
    orderCalls = [];
    shipment = {
      id: 3,
      orderId: 7,
      method: "PICKUP",
      status: "PENDING",
      shippedAt: null,
      deliveredAt: null,
      order: { status: "PENDING" },
    };

    const shipmentRepo = {
      withTransaction: (cb: any) => cb({}),
      getById: vi.fn(async () => shipment),
      lockOrder: vi.fn(async () => {}),
      updateShipment: vi.fn(async () => ({})),
    };
    const orderRepo = {
      updateOrderFields: vi.fn(async (_id: number, fields: any) => {
        orderCalls.push(fields);
        return {};
      }),
    };

    shipmentService = new ShipmentService(shipmentRepo as any, orderRepo as any);
  });

  it("PREPARING marca la orden como PROCESSING", async () => {
    await shipmentService.addEvent(3, { status: "PREPARING" } as any);

    expect(orderCalls).toEqual([{ status: "PROCESSING" }]);
  });

  it("READY_FOR_PICKUP marca SHIPPED aunque la orden haya quedado en PENDING", async () => {
    await shipmentService.addEvent(3, { status: "READY_FOR_PICKUP" } as any);

    expect(orderCalls).toEqual([{ status: "SHIPPED" }]);
    expect(notify).toHaveBeenCalledWith("ready", 7);
  });
});
