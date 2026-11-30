/**
 * Agregados de órdenes para Inicio y Estadísticas del dashboard
 * (GET /order/stats). Espejo de `computeStats` de
 * ecommerceDashboard/src/app/hooks/useOrderStats.ts — si cambia una regla
 * de negocio (qué cuenta como venta, cómo se reparten envíos) hay que
 * actualizar ambos lados.
 *
 * Las fechas de `byDay` se calculan en hora de Argentina: el servidor corre
 * en UTC y sin esto los pedidos de la noche caían en el día siguiente.
 */

/** Etiqueta para envíos sin departamento informado. */
export const NO_ZONE = "Sin departamento";

const STATS_TZ = "America/Argentina/Mendoza";
const dayFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: STATS_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" en hora argentina. */
const dayKey = (d: Date) => {
  const parts = dayFmt.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

const CLOSED_ITEM_STATUSES = new Set(["CANCELLED", "RETURNED", "OUT_OF_STOCK"]);

/** Unidades de stock (g/u) que representa una línea. */
const itemStockUnits = (it: any) =>
  it.selectedBulkOption ? it.quantity * it.selectedBulkOption : it.quantity;

/** Total de la línea = precio unitario × unidades de precio − descuento. */
const itemTotal = (it: any) => {
  const units = itemStockUnits(it);
  const priceUnits = it.productVariant?.contentMeasure === "KG" ? units / 1000 : units;
  return Math.max(0, it.unitPriceSnapshot * priceUnits - (it.discountAppliedSnapshot || 0));
};

/** Suma `days` a un "YYYY-MM-DD" (aritmética en UTC, sin depender de la TZ del server). */
const addDays = (key: string, days: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * `revenue` son ventas de PRODUCTOS (`totalPrice`); lo cobrado por envío va
 * aparte en `shipping` para no mezclar los dos ingresos.
 */
export function computeOrderStats(orders: any[], sinceDay: string) {
  const valid = orders.filter((o) => o.status !== "CANCELLED");
  const revenue = valid.reduce((s, o) => s + (Number(o.totalPrice) || 0), 0);

  // Envíos: ingresos, retiro vs domicilio y apertura por departamento.
  let shippingRevenue = 0;
  let deliveries = 0;
  let pickups = 0;
  let paidDeliveries = 0;
  const byZoneMap = new Map<string, { zone: string; revenue: number; count: number }>();
  const byProvider = new Map<string, { count: number; revenue: number }>();
  const byChannel = { web: { count: 0, revenue: 0 }, counter: { count: 0, revenue: 0 } };
  valid.forEach((o) => {
    const ch = o.channel === "COUNTER" ? byChannel.counter : byChannel.web;
    ch.count += 1;
    ch.revenue += Number(o.totalPrice) || 0;
    // Las ventas de mostrador no son retiros ni envíos
    if (o.channel === "COUNTER") return;
    const cost = Number(o.shippingCost) || 0;
    shippingRevenue += cost;
    if ((o.shippingMethod ?? o.shipment?.method) !== "DELIVERY") {
      pickups += 1;
      return;
    }
    deliveries += 1;
    if (cost > 0) paidDeliveries += 1;
    const zone = o.shippingZone || o.shipment?.zone || NO_ZONE;
    const z = byZoneMap.get(zone) ?? { zone, revenue: 0, count: 0 };
    byZoneMap.set(zone, { zone, revenue: z.revenue + cost, count: z.count + 1 });
    const provider = o.shippingProvider || "own";
    const p = byProvider.get(provider) ?? { count: 0, revenue: 0 };
    byProvider.set(provider, { count: p.count + 1, revenue: p.revenue + cost });
  });
  const shipping = {
    revenue: shippingRevenue,
    deliveries,
    pickups,
    /** Promedio cobrado por envío a domicilio (los gratis cuentan como $0). */
    avgCost: deliveries ? shippingRevenue / deliveries : 0,
    paidDeliveries,
    byZone: [...byZoneMap.values()].sort((a, b) => b.revenue - a.revenue || b.count - a.count),
    byProvider: [...byProvider.entries()].map(([provider, v]) => ({ provider, ...v })).sort((a, b) => b.count - a.count),
  };

  // Ventas por día, con días vacíos en 0 para no mentir en el eje temporal.
  // `web`/`counter` reparten la facturación de productos por canal.
  const byDayMap = new Map<string, { revenue: number; orders: number; web: number; counter: number }>();
  const today = dayKey(new Date());
  for (let d = sinceDay; d <= today; d = addDays(d, 1)) {
    byDayMap.set(d, { revenue: 0, orders: 0, web: 0, counter: 0 });
  }
  valid.forEach((o) => {
    const k = dayKey(new Date(o.createdAt));
    const cur = byDayMap.get(k) ?? { revenue: 0, orders: 0, web: 0, counter: 0 };
    const total = Number(o.totalPrice || 0);
    cur.revenue += total;
    cur.orders += 1;
    if (o.channel === "COUNTER") cur.counter += total;
    else cur.web += total;
    byDayMap.set(k, cur);
  });
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({ day, label: day.slice(8, 10) + "/" + day.slice(5, 7), ...v }));

  const byStatus = new Map<string, number>();
  orders.forEach((o) => byStatus.set(o.status, (byStatus.get(o.status) ?? 0) + 1));

  const byPayment = new Map<string, { count: number; revenue: number }>();
  valid.forEach((o) => {
    const cur = byPayment.get(o.paymentType) ?? { count: 0, revenue: 0 };
    byPayment.set(o.paymentType, { count: cur.count + 1, revenue: cur.revenue + Number(o.totalPrice || 0) });
  });

  const products = new Map<string, { name: string; revenue: number; lines: number; web: number; counter: number }>();
  let discounts = 0;
  valid.forEach((o) => {
    const counter = o.channel === "COUNTER";
    o.orderItems?.forEach((it: any) => {
      if (CLOSED_ITEM_STATUSES.has(it.status)) return;
      discounts += Number(it.discountAppliedSnapshot) || 0;
      const name =
        it.variantNameSnapshot && it.variantNameSnapshot !== it.productNameSnapshot
          ? `${it.productNameSnapshot} · ${it.variantNameSnapshot}`
          : it.productNameSnapshot;
      const key = String(it.productVariantId ?? name);
      const cur = products.get(key) ?? { name, revenue: 0, lines: 0, web: 0, counter: 0 };
      const amt = itemTotal(it);
      cur.revenue += amt;
      cur.lines += 1;
      if (counter) cur.counter += amt;
      else cur.web += amt;
      products.set(key, cur);
    });
  });

  return {
    /** Ventas de productos (sin envío). */
    revenue,
    /** Lo cobrado a clientes: productos + envío. */
    chargedRevenue: revenue + shippingRevenue,
    shipping,
    /** Tienda online vs. mostrador (solo productos, sin canceladas). */
    byChannel,
    validCount: valid.length,
    avgTicket: valid.length ? revenue / valid.length : 0,
    discounts,
    byDay,
    /** Objeto plano (JSON no serializa Map): { PENDING: n, ... } */
    byStatus: Object.fromEntries(byStatus),
    byPayment: [...byPayment.entries()].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.revenue - a.revenue),
    /** Ranking completo por facturación; cada entrada trae el detalle por canal (`web`/`counter`). */
    topProducts: [...products.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 50),
  };
}
