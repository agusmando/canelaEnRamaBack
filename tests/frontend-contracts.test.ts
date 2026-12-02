import { expect, test } from "vitest";
import { permissionsForRoles, primaryStaffRole } from "../src/config/rbac.js";
import { parsePaymentType } from "../src/services/order.service.js";
import { quoteShippingZone } from "../src/services/shipping.service.js";
import { productSearchQueryMapping } from "../src/mappings/products/product-search.mapping.js";
import { prismaQueryBuilder } from "../src/utils/prismaQueryBuilder.js";

test("payment methods match the operational checkout methods", () => {
  expect(parsePaymentType("cash")).toBe("CASH");
  expect(parsePaymentType("TRANSFER")).toBe("TRANSFER");
  expect(() => parsePaymentType("DEBIT")).toThrow(/paymentType debe ser uno de CASH, TRANSFER, MERCADOPAGO/);
  expect(() => parsePaymentType("CREDIT")).toThrow(/paymentType debe ser uno de CASH, TRANSFER, MERCADOPAGO/);
});

test("role permissions match the dashboard role matrix", () => {
  expect(permissionsForRoles(["ADMIN"]).includes("users.manage")).toBe(true);
  expect(permissionsForRoles(["EDITOR"]).includes("content.edit")).toBe(true);
  expect(permissionsForRoles(["EDITOR"]).includes("orders.manage")).toBe(true);
  expect(permissionsForRoles(["EMPLOYEE"]).includes("orders.manage")).toBe(true);
  expect(permissionsForRoles(["EMPLOYEE"]).includes("users.manage")).toBe(false);
  expect(primaryStaffRole(["EMPLOYEE", "ADMIN"])).toBe("ADMIN");
});

test("shipping quote only exposes an active configured own-carrier zone", () => {
  expect(quoteShippingZone({ name: "Godoy Cruz", price: 250, etaMinutes: 120 }, "Godoy Cruz")).toEqual({
    available: true,
    provider: "own",
    price: 250,
    currency: "ARS",
    etaMinutes: 120,
    zone: "Godoy Cruz",
    providerQuoteId: null,
    reason: null,
  });
  expect(quoteShippingZone(null, "Godoy Cruz").available).toBe(false);
  expect(quoteShippingZone(null, null).zone).toBeNull();
});

test("product q searches product and related catalog names instead of being ignored", () => {
  expect(
    prismaQueryBuilder({ q: "almendra tostada", currentPage: "1", amountPerPage: "20" }, productSearchQueryMapping),
  ).toEqual({
    AND: [
      {
        OR: [
          { name: { contains: "almendra", mode: "insensitive" } },
          { description: { contains: "almendra", mode: "insensitive" } },
          { Category: { name: { contains: "almendra", mode: "insensitive" } } },
          { Brand: { name: { contains: "almendra", mode: "insensitive" } } },
          { Tags: { some: { name: { contains: "almendra", mode: "insensitive" } } } },
          { variants: { some: { name: { contains: "almendra", mode: "insensitive" } } } },
        ],
      },
      {
        OR: [
          { name: { contains: "tostada", mode: "insensitive" } },
          { description: { contains: "tostada", mode: "insensitive" } },
          { Category: { name: { contains: "tostada", mode: "insensitive" } } },
          { Brand: { name: { contains: "tostada", mode: "insensitive" } } },
          { Tags: { some: { name: { contains: "tostada", mode: "insensitive" } } } },
          { variants: { some: { name: { contains: "tostada", mode: "insensitive" } } } },
        ],
      },
    ],
  });
});
