import { expect, test } from "vitest";
import { getAllowedCorsOrigins } from "../src/config/cors.js";

test("CORS permite una lista separada por comas", () => {
  expect(getAllowedCorsOrigins("https://tienda.com, https://admin.tienda.com", "development")).toEqual([
    "https://tienda.com",
    "https://admin.tienda.com",
  ]);
});

test("CORS falla en producción sin lista", () => {
  expect(() => getAllowedCorsOrigins("", "production")).toThrow(/CORS_ORIGINS es obligatorio en producción/);
});
