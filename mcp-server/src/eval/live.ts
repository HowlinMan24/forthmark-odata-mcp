// Run every example query in the catalog against the real SAP system (default: the public sandbox).
// Checks that SAP accepts what the compiler builds. Prints one line per example; no data is stored.
//   npm run eval:live                (catalog examples)
//   npm run eval:live -- --readiness (the answer group of the 50-case readiness set)
import { loadCatalog } from "../catalog/load.js";
import { query } from "../query/engine.js";
import { SapClient } from "../sap.js";
import { SANDBOX_BASE_URL } from "../config.js";
import { READINESS } from "./testset.js";

const catalog = loadCatalog(process.env.CATALOG_PATH);
const sap = new SapClient({ baseUrl: process.env.SAP_BASE_URL || SANDBOX_BASE_URL, apiKey: process.env.SAP_API_KEY, timeoutMs: 30_000 });
let ok = 0;
let failed = 0;
const cases = process.argv.includes("--readiness")
  ? READINESS.filter((c) => c.group === "answer").map((c) => ({ label: c.id, question: c.question, req: c.call }))
  : catalog.datasets.flatMap((d) => d.examples.map((e) => ({ label: d.id, question: e.question, req: { dataset: d.id, ...e.query } })));
for (const c of cases) {
  const started = Date.now();
  try {
    const r = await query(sap, catalog, c.req);
    ok++;
    const total = "total_matches" in r ? ` of ${r.total_matches}` : "";
    console.log(`OK   ${c.label.padEnd(22)} ${String(r.returned).padStart(3)} rows${total}  ${Date.now() - started}ms  "${c.question}"  [${r.filter}]`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${c.label.padEnd(22)} "${c.question}": ${err instanceof Error ? err.message : err}`);
  }
}
console.log(`\n${ok} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
