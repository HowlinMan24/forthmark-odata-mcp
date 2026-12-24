import { readFileSync } from "node:fs";
import type { Catalog } from "./types.js";

/** Load the built catalog. Default: catalog/s4-sandbox.catalog.json next to src/ and dist/. */
export function loadCatalog(path?: string): Catalog {
  const file = path ? path : new URL("../../catalog/s4-sandbox.catalog.json", import.meta.url);
  const catalog = JSON.parse(readFileSync(file, "utf8")) as Catalog;
  if (!Array.isArray(catalog.datasets) || catalog.datasets.length === 0) throw new Error("Catalog has no datasets.");
  return catalog;
}
