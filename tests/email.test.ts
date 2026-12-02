import { expect, test } from "vitest";
import { renderBrandedEmail } from "../src/services/email.service.js";

test("emails de marca incluyen logo, acción y versión de texto", () => {
  const { html, text } = renderBrandedEmail(
    {
      subject: "Confirmá tu correo",
      preheader: "Un paso más para dejar tu cuenta lista.",
      heading: "¡Gracias por sumarte!",
      greeting: "Hola,",
      paragraphs: ["Confirmá tu correo para cuidar tu cuenta."],
      action: { label: "Confirmar mi correo", url: "https://example.com/verify" },
    },
    "https://canelaenrama.com.ar/favicon.png",
  );

  expect(html).toMatch(/alt="Canela en Rama"/);
  expect(html).toMatch(/https:\/\/canelaenrama\.com\.ar\/favicon\.png/);
  expect(html).toMatch(/Confirmar mi correo/);
  expect(text).toMatch(/Confirmar mi correo: https:\/\/example\.com\/verify/);
  expect(text).toMatch(/Con cariño/);
});

test("el contenido dinámico se escapa en el HTML", () => {
  const { html } = renderBrandedEmail(
    {
      subject: "Pedido",
      preheader: "Novedades",
      heading: "Hola <script>alert(1)</script>",
      greeting: "Hola,",
      paragraphs: ["Falta <almendra> & más."],
      action: { label: "Ver pedido", url: "https://example.com/?a=1&b=2" },
    },
    "https://canelaenrama.com.ar/favicon.png",
  );

  expect(html).not.toMatch(/<script>/);
  expect(html).toMatch(/&lt;script&gt;/);
  expect(html).toMatch(/&lt;almendra&gt; &amp; más\./);
  expect(html).toMatch(/a=1&amp;b=2/);
});
