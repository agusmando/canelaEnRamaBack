/**
 * Aplica descripciones y etiquetas de productos desde un JSON generado por
 * revisión (formato: [{ id, description, tags: string[] }]).
 *
 *   tsx scripts/apply-descriptions.ts <archivo.json>           → usa .env (prod)
 *   DOTENV_CONFIG_PATH=.env.dev tsx scripts/apply-descriptions.ts <archivo.json>
 *                                                             → base dev
 *
 * - description: pisa la descripción existente (null/vacío si el JSON lo trae null).
 * - tags: las etiquetas se crean si no existen y se REEMPLAZAN las que tenga el
 *   producto (connect exacto del set propuesto; vacío = quita todas).
 */
import "dotenv/config";
import fs from "node:fs";
import { prisma } from "../src/config/prisma/client.js";

const file = process.argv[2];
if (!file) {
  console.error("Uso: tsx scripts/apply-descriptions.ts <archivo.json>");
  process.exit(1);
}

const entries = JSON.parse(fs.readFileSync(file, "utf8")) as {
  id: number;
  description?: string | null;
  tags?: string[];
}[];

if (!Array.isArray(entries) || !entries.length) {
  console.error("El JSON debe ser un array no vacío");
  process.exit(1);
}

// Cache de tags por nombre (idempotente, case-insensitive)
const tagIds = new Map<string, number>();
async function tagIdFor(name: string): Promise<number> {
  const key = name.trim().toLowerCase();
  const cached = tagIds.get(key);
  if (cached) return cached;
  const existing = await prisma.tag.findFirst({ where: { name: { equals: name.trim(), mode: "insensitive" } } });
  const tag =
    existing ??
    (await prisma.tag.create({ data: { name: name.trim(), active: true } }));
  tagIds.set(key, tag.id);
  if (!existing) console.log(`  + etiqueta nueva: "${tag.name}"`);
  return tag.id;
}

let updated = 0;
for (const entry of entries) {
  const product = await prisma.product.findUnique({ where: { id: entry.id }, select: { id: true } });
  if (!product) {
    console.warn(`Producto ${entry.id} no existe, se omite`);
    continue;
  }

  const tagIdsList: number[] = [];
  for (const t of entry.tags ?? []) {
    const id = await tagIdFor(t);
    if (!tagIdsList.includes(id)) tagIdsList.push(id);
  }

  await prisma.product.update({
    where: { id: entry.id },
    data: {
      description: entry.description ?? null,
      Tags: { set: tagIdsList.map((id) => ({ id })) },
    },
  });
  updated++;
}

console.log(`Listo: ${updated}/${entries.length} productos actualizados.`);
await prisma.$disconnect();
