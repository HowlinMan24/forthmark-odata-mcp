// Live chart demo: real MCP calls to sap_chart against the SAP sandbox, one per question.
// It plays the agent's part with fixed tool arguments (no language model needed), then writes
// one HTML page that shows each answer the way every channel would get it:
// Teams card, MCP client (Claude, VS Code), email digest, Slack text, CSV for Excel / Power BI.
//   npm run demo:charts                      -> demo-out/charts/index.html
//   npm run demo:charts -- --record <file>   -> also saves the runs as JSON (for the website)

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../app.js";
import { loadCatalog } from "../catalog/load.js";
import { SapClient } from "../sap.js";
import { SANDBOX_BASE_URL } from "../config.js";
import { renderSvg } from "../analytics/render.js";
import { toMarkdown, vegaLiteSpec } from "../analytics/chart.js";
import type { Analysis } from "../analytics/analyze.js";

interface Scenario { id: string; who: string; question: string; args: Record<string, unknown> }

export const chartScenarios: Scenario[] = [
  {
    id: "spend-by-supplier",
    who: "Head of purchasing",
    question: "Who did we spend the most with on supplier invoices this month?",
    args: { dataset: "supplier_invoices", group_by: "InvoicingParty", measure: "InvoiceGrossAmount", filters: [{ field: "PostingDate", op: "between", value: "startOfMonth", to: "today" }], top: 8, max_rows: 3000, title: "Supplier invoice spend this month, by supplier" },
  },
  {
    id: "orders-per-day",
    who: "Sales manager",
    question: "How much did we sell per day over the last two weeks?",
    args: { dataset: "sales_orders", group_by: "SalesOrderDate", time_bucket: "day", measure: "TotalNetAmount", filters: [{ field: "SalesOrderDate", op: "between", value: "today-14d", to: "today" }], max_rows: 3000, title: "Sales order value per day, last two weeks" },
  },
  {
    id: "top-customers-week",
    who: "Sales manager",
    question: "Which customers ordered the most in the last 7 days?",
    args: { dataset: "sales_orders", group_by: "SoldToParty", measure: "TotalNetAmount", filters: [{ field: "SalesOrderDate", op: "ge", value: "today-7d" }], top: 8, max_rows: 3000, title: "Order value by customer, last 7 days" },
  },
  {
    id: "spend-by-material-group",
    who: "Plant controller",
    question: "How is purchasing spend at plant 1010 split by material group?",
    args: { dataset: "purchase_order_items", group_by: "MaterialGroup", measure: "NetPriceAmount", times: "OrderQuantity", filters: [{ field: "Plant", op: "eq", value: "1010" }], top: 6, chart: "donut", max_rows: 5000, title: "Purchase order value at plant 1010, by material group" },
  },
  {
    id: "blocked-invoices",
    who: "Accounts payable",
    question: "Which suppliers have invoices blocked for payment?",
    args: { dataset: "supplier_invoices", group_by: "InvoicingParty", filters: [{ field: "PaymentBlockingReason", op: "notempty" }], chart: "column", top: 6, title: "Invoices blocked for payment, by supplier" },
  },
  {
    id: "stock-by-location",
    who: "Warehouse lead",
    question: "Where is our stock at plant 1710?",
    args: { dataset: "material_stock", group_by: "StorageLocation", measure: "MatlWrhsStkQtyInMatlBaseUnit", filters: [{ field: "Plant", op: "eq", value: "1710" }], top: 8, max_rows: 2000, title: "Stock at plant 1710, by storage location" },
  },
];

type ChartResult = Analysis & { adaptive_card: Record<string, unknown>; vega_lite: Record<string, unknown>; csv: string };
interface Run { scenario: Scenario; ms: number; result?: ChartResult; error?: string; pngBytes?: number; svg?: string }

const argv = process.argv;
const recordIdx = argv.indexOf("--record");
const recordFile = recordIdx > -1 ? argv[recordIdx + 1] : undefined;
const outDir = join(process.cwd(), "demo-out", "charts");

const sap = new SapClient({ baseUrl: process.env.SAP_BASE_URL || SANDBOX_BASE_URL, apiKey: process.env.SAP_API_KEY, timeoutMs: 60_000 });
const app = createApp({ sap, log: () => {}, catalog: loadCatalog(), toolset: "generic", rateLimitPerMinute: 0 });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const client = new Client({ name: "chart-demo", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));

const runs: Run[] = [];
try {
  const tools = await client.listTools();
  console.log(`MCP tools: ${tools.tools.map((t) => t.name).join(", ")}`);
  for (const s of chartScenarios) {
    const t = Date.now();
    const res = await client.callTool({ name: "sap_chart", arguments: s.args });
    const ms = Date.now() - t;
    const content = res.content as Array<{ type: string; text?: string; data?: string }>;
    if (res.isError) {
      runs.push({ scenario: s, ms, error: content[0].text });
      console.log(`✗ ${s.question}\n  ${content[0].text}`);
      continue;
    }
    const result = JSON.parse(content[0].text!) as ChartResult;
    const png = content.find((c) => c.type === "image");
    const svg = await renderSvg(vegaLiteSpec(result, { bare: true, compact: true }));
    runs.push({ scenario: s, ms, result, svg, pngBytes: png?.data ? Buffer.from(png.data, "base64").length : 0 });
    console.log(`✓ ${s.question} (${ms} ms)\n  ${result.insights.join(" ")}\n  ${result.coverage.text}`);
  }
} finally {
  await client.close();
  server.close();
}

mkdirSync(outDir, { recursive: true });
const when = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
writeFileSync(join(outDir, "index.html"), page(runs, when));
console.log(`\nDemo page: ${join(outDir, "index.html")}`);

if (recordFile) {
  const recorded = runs.filter((r) => r.result).map((r) => ({
    id: r.scenario.id,
    who: r.scenario.who,
    question: r.scenario.question,
    tool: "sap_chart",
    args: r.scenario.args,
    ms: r.ms,
    title: r.result!.title,
    chart: r.result!.chart,
    points: r.result!.points,
    insights: r.result!.insights,
    notes: r.result!.notes,
    coverage: r.result!.coverage,
    filter: r.result!.filter,
    source: r.result!.source,
    measure: r.result!.measure,
    svg: r.svg,
  }));
  writeFileSync(recordFile, JSON.stringify({ recordedAt: new Date().toISOString().slice(0, 10), system: "SAP S/4HANA Cloud sandbox (public demo data)", runs: recorded }, null, 2) + "\n");
  console.log(`Recorded to ${recordFile}`);
}

// ---------------------------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function teamsCard(r: ChartResult, svg: string): string {
  return `<div class="teams">
    <div class="teams-bar"><span class="dot"></span><b>SAP Assistant</b><span class="muted"> · Demo agent · now</span></div>
    <div class="card">
      <div class="card-title">${esc(r.title)}</div>
      <div class="card-chart">${svg}</div>
      ${r.insights.map((t) => `<div class="card-line">• ${esc(t)}</div>`).join("")}
      ${r.notes.map((t) => `<div class="card-sub">${esc(t)}</div>`).join("")}
      <div class="card-sub">Source: ${esc(r.source)}. Filter: ${esc(r.filter)}. ${esc(r.coverage.text)}</div>
      <div class="card-actions"><span class="btn">Open the full report in Power BI</span><span class="btn ghost">Ask a follow-up</span></div>
    </div>
  </div>`;
}

function emailDigest(r: ChartResult, svg: string): string {
  return `<div class="email">
    <div class="email-head"><div><b>From:</b> SAP Assistant &lt;reports@contoso.example&gt;</div><div><b>Subject:</b> Monday numbers: ${esc(r.title)}</div></div>
    <p>Good morning,</p><p>Here are this week's numbers, straight from SAP:</p>
    <div class="card-chart">${svg}</div>
    <ul>${r.insights.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
    <p class="card-sub">${esc(r.coverage.text)} Reply to this email with a question to ask SAP.</p>
  </div>`;
}

function mcpView(run: Run): string {
  const r = run.result!;
  const slim = { title: r.title, chart: r.chart, points: r.points, insights: r.insights, coverage: r.coverage, filter: r.filter, source: r.source };
  return `<div class="mcp">
    <div class="mcp-call"><span class="tag">tools/call</span> <b>sap_chart</b><pre>${esc(JSON.stringify(run.scenario.args, null, 2))}</pre></div>
    <div class="mcp-res"><span class="tag">result</span> text (JSON, shortened) + image/png (${Math.round((run.pngBytes ?? 0) / 1024)} KB)<pre>${esc(JSON.stringify(slim, null, 2))}</pre></div>
    <p class="card-sub">Any MCP client gets this: Claude Desktop and claude.ai show the PNG inline, VS Code and Copilot Studio read the facts.</p>
  </div>`;
}

function page(runs: Run[], when: string): string {
  const ok = runs.filter((r) => r.result);
  const tabs = ["Teams / M365 Copilot", "Claude & any MCP client", "Email digest", "Slack / text chat", "Excel / Power BI (CSV)", "Teams card JSON"];
  const sections = runs.map((run, i) => {
    if (!run.result) return `<section class="q"><h2>${esc(run.scenario.question)}</h2><p class="err">Error: ${esc(run.error ?? "")}</p></section>`;
    const r = run.result;
    const svg = run.svg ?? "";
    const panes = [
      teamsCard(r, svg),
      mcpView(run),
      emailDigest(r, svg),
      `<pre class="md">${esc(toMarkdown(r))}</pre>`,
      `<pre class="md">${esc(r.csv)}</pre><p class="card-sub">Open in Excel, or load into Power BI as a table. The same numbers, no copy-paste.</p>`,
      `<pre class="md">${esc(JSON.stringify(r.adaptive_card, null, 2))}</pre><p class="card-sub">Adaptive Card 1.5 with a native Teams chart element. Teams draws the chart itself; the preview on the first tab is drawn from the same data.</p>`,
    ];
    return `<section class="q" id="${run.scenario.id}">
      <div class="who">${esc(run.scenario.who)} asks</div>
      <h2>“${esc(run.scenario.question)}”</h2>
      <div class="meta">1 tool call · <b>sap_chart</b> · ${run.ms} ms · ${esc(r.coverage.text)}</div>
      <div class="tabs" role="tablist">${tabs.map((t, j) => `<button class="tab${j === 0 ? " on" : ""}" data-q="${i}" data-t="${j}">${t}</button>`).join("")}</div>
      ${panes.map((p, j) => `<div class="pane${j === 0 ? " on" : ""}" data-q="${i}" data-t="${j}">${p}</div>`).join("")}
    </section>`;
  });
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ask SAP for a chart: live demo</title>
<style>
:root{--blue:#1d4cff;--ink:#0b1220;--grey:#5a6475;--line:#e3e7ed;--mist:#f3f5f8;--lime:#c6f36b}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Helvetica Neue",Helvetica,Arial,sans-serif;color:var(--ink);background:var(--mist)}
header{background:var(--ink);color:#fff;padding:40px 24px 32px}header .in,main{max-width:1040px;margin:0 auto}
header h1{font-size:34px;line-height:1.1;margin:8px 0 10px;letter-spacing:-.02em}header p{color:#c9d1de;margin:0;max-width:720px}
.pill{display:inline-block;background:var(--lime);color:var(--ink);font-size:12px;font-weight:600;padding:3px 10px;border-radius:99px}
.flow{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px}.flow span{border:1px solid #2a3550;border-radius:8px;padding:6px 10px;font-size:13px;color:#e6ecff}
main{padding:24px}.q{background:#fff;border:1px solid var(--line);border-radius:16px;padding:24px;margin:0 0 24px}
.who{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--blue);font-weight:700}
h2{margin:4px 0 6px;font-size:22px;letter-spacing:-.01em}.meta{color:var(--grey);font-size:13px;margin-bottom:14px}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}.tab{border:1px solid var(--line);background:#fff;border-radius:99px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer;color:var(--grey)}
.tab.on{background:var(--blue);border-color:var(--blue);color:#fff}.pane{display:none}.pane.on{display:block}
.teams{background:#f5f5f5;border-radius:12px;padding:16px;max-width:760px}.teams-bar{font-size:13px;margin-bottom:8px}.dot{display:inline-block;width:22px;height:22px;border-radius:6px;background:var(--blue);vertical-align:middle;margin-right:8px}
.card{background:#fff;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12);padding:16px}.card-title{font-weight:700;font-size:16px;margin-bottom:8px}
.card-chart svg{max-width:100%;height:auto}.card-line{font-size:14px;margin:4px 0}.card-sub{font-size:12px;color:var(--grey);margin:6px 0}
.card-actions{display:flex;gap:8px;margin-top:12px}.btn{border:1px solid #5b5fc7;color:#5b5fc7;border-radius:4px;padding:6px 12px;font-size:13px;font-weight:600}.btn.ghost{border-color:#ccc;color:#444}
.muted{color:var(--grey)}pre{background:var(--mist);border:1px solid var(--line);border-radius:8px;padding:12px;overflow:auto;font:12px/1.5 ui-monospace,Menlo,monospace;max-height:420px}
.tag{background:var(--ink);color:#fff;font-size:11px;padding:2px 8px;border-radius:99px;margin-right:4px}.mcp-call,.mcp-res{margin-bottom:10px}
.email{border:1px solid var(--line);border-radius:12px;padding:18px;max-width:720px}.email-head{font-size:13px;color:var(--grey);border-bottom:1px solid var(--line);padding-bottom:8px;margin-bottom:8px}
.err{color:#c8322b}footer{max-width:1040px;margin:0 auto;padding:0 24px 40px;color:var(--grey);font-size:13px}
</style></head><body>
<header><div class="in"><span class="pill">Live run · ${esc(when)}</span>
<h1>Ask SAP a question. Get a chart and the facts.</h1>
<p>${ok.length} questions, answered just now from the public SAP S/4HANA sandbox through one MCP tool, <b>sap_chart</b>. The server reads the rows, adds them up in code, draws the chart and says how many rows the answer is based on. The same answer then goes to every channel below.</p>
<div class="flow"><span>Question</span><span>→ sap_chart (MCP)</span><span>→ SAP OData, read-only</span><span>→ numbers in code</span><span>→ Teams · Claude · email · Slack · Excel · Power BI</span></div>
</div></header>
<main>${sections.join("")}</main>
<footer>Demo data only: SAP Business Accelerator Hub sandbox. In this demo the tool arguments are fixed per question; in the agent, the language model picks them from the user's words and the catalog. Teams preview is drawn from the same card data; in Teams the chart is drawn by Teams. Forthmark · forthmarksystems.com</footer>
<script>
document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{const q=b.dataset.q,t=b.dataset.t;
document.querySelectorAll('[data-q="'+q+'"]').forEach(e=>e.classList.toggle('on',e.dataset.t===t));}));
</script></body></html>`;
}
