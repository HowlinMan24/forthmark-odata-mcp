// Build the catalog from SAP's live $metadata and the curation file.
//
//   npm run catalog:build                      -> catalog/s4-sandbox.catalog.json
//   npm run catalog:discover -- API_SALES_ORDER_SRV A_SalesOrder
//                                              -> prints a draft curation entry with every field,
//                                                 for a person to trim and annotate
//
// Reads SAP_BASE_URL and SAP_API_KEY from the environment. Metadata is cached in .cache/metadata.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseMetadata, type MetaEntitySet } from "./metadata.js";
import { buildCatalog, type Curation } from "./build.js";
import { SANDBOX_BASE_URL } from "../config.js";

const ROOT = process.cwd();
const CACHE = join(ROOT, ".cache", "metadata");

async function metadataFor(service: string): Promise<MetaEntitySet[]> {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${service.replace(/[^\w]/g, "_")}.xml`);
  if (!existsSync(file) || process.env.REFRESH === "true") {
    const base = (process.env.SAP_BASE_URL || SANDBOX_BASE_URL).replace(/\/+$/, "");
    const headers: Record<string, string> = { Accept: "application/xml" };
    if (process.env.SAP_API_KEY) headers.APIKey = process.env.SAP_API_KEY;
    const res = await fetch(`${base}/${service}/$metadata`, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Could not read $metadata for ${service}: HTTP ${res.status}`);
    writeFileSync(file, await res.text());
  }
  return parseMetadata(readFileSync(file, "utf8"));
}

async function build(curationFile: string, outFile: string) {
  const curation = JSON.parse(readFileSync(curationFile, "utf8")) as Curation;
  const metadata = new Map<string, MetaEntitySet[]>();
  for (const service of new Set(curation.datasets.map((d) => d.service))) metadata.set(service, await metadataFor(service));
  const catalog = buildCatalog(curation, metadata);
  writeFileSync(outFile, JSON.stringify(catalog, null, 2) + "\n");
  console.log(`Catalog written: ${outFile} (${catalog.datasets.length} datasets, ${catalog.datasets.reduce((n, d) => n + d.fields.length, 0)} fields)`);
}

async function discover(service: string, entitySet?: string) {
  const sets = await metadataFor(service);
  if (!entitySet) {
    for (const s of sets) console.log(`${s.name}\t${s.fields.length} fields${s.requiresFilter ? "\trequires filter" : ""}`);
    return;
  }
  const s = sets.find((x) => x.name === entitySet);
  if (!s) throw new Error(`${entitySet} not in ${service}. Run without an entity set to list them.`);
  const draft = {
    id: entitySet.replace(/^A_/, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase(),
    title: s.label ?? entitySet,
    description: "TODO: one or two sentences in business words. Say what one row is.",
    service,
    entitySet,
    defaultSelect: s.fields.filter((f) => f.key).map((f) => f.name),
    maxRows: 50,
    fields: s.fields.filter((f) => f.filterable).map((f) => ({ name: f.name, label: f.label })),
  };
  console.log(JSON.stringify(draft, null, 2));
  console.error("Delete every field the agent should not see (personal data, prices if needed), then add synonyms and code meanings.");
}

const [cmd, a, b] = process.argv.slice(2);
const run = cmd === "discover" ? discover(a, b) : build(a || join(ROOT, "catalog", "s4-sandbox.curation.json"), b || join(ROOT, "catalog", "s4-sandbox.catalog.json"));
run.catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
