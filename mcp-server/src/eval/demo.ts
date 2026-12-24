// Scripted walk-through of the generic tools, over real MCP, against the SAP sandbox.
// It plays the agent's part with fixed steps, so you can see exactly which tool calls
// a question turns into. With --record <file>, it saves the steps and rows as JSON
// (used for the website playground; SAP sandbox demo data only).
//   npm run demo:generic
//   npm run demo:generic -- --record runs.json

import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../app.js";
import { loadCatalog } from "../catalog/load.js";
import { SapClient } from "../sap.js";
import { SANDBOX_BASE_URL } from "../config.js";

type Args = Record<string, unknown>;
interface Step { tool: string; args: Args | ((prev: Record<string, unknown>[]) => Args) }
interface Scenario { id: string; question: string; steps: Step[] }

const scenarios: Scenario[] = [
  {
    id: "po-by-supplier-name",
    question: "Show me the latest purchase orders with Domestic US Supplier 1.",
    steps: [
      { tool: "sap_lookup", args: { dataset: "suppliers", text: "Domestic US Supplier 1", limit: 3 } },
      {
        tool: "sap_query",
        args: (prev) => {
          const matches = (prev[0].matches as Array<{ Supplier: string; SupplierName: string }>) ?? [];
          const exact = matches.find((m) => m.SupplierName === "Domestic US Supplier 1") ?? matches[0];
          return { dataset: "purchase_orders", filters: [{ field: "Supplier", op: "eq", value: exact?.Supplier ?? "" }], top: 5, include_total: true };
        },
      },
    ],
  },
  {
    id: "deliveries-this-week",
    question: "Which purchase order deliveries are due this week?",
    steps: [{ tool: "sap_query", args: { dataset: "po_schedule_lines", filters: [{ field: "ScheduleLineDeliveryDate", op: "between", value: "startOfWeek", to: "endOfWeek" }], top: 8, include_total: true } }],
  },
  {
    id: "blocked-invoices",
    question: "Which supplier invoices are blocked for payment?",
    steps: [{ tool: "sap_query", args: { dataset: "supplier_invoices", filters: [{ field: "PaymentBlockingReason", op: "notempty" }], top: 8, include_total: true } }],
  },
  {
    id: "sales-order-status",
    question: "What is the status of sales order 1?",
    steps: [{ tool: "sap_query", args: { dataset: "sales_orders", filters: [{ field: "SalesOrder", op: "eq", value: "1" }] } }],
  },
  {
    id: "open-sales-orders",
    question: "How many sales orders for customer 17100001 are not fully delivered?",
    steps: [{ tool: "sap_query", args: { dataset: "sales_orders", filters: [{ field: "SoldToParty", op: "eq", value: "17100001" }, { field: "OverallDeliveryStatus", op: "ne", value: "C" }], top: 5, include_total: true } }],
  },
];

const recordIdx = process.argv.indexOf("--record");
const recordFile = recordIdx > -1 ? process.argv[recordIdx + 1] : undefined;

const sap = new SapClient({ baseUrl: process.env.SAP_BASE_URL || SANDBOX_BASE_URL, apiKey: process.env.SAP_API_KEY, timeoutMs: 30_000 });
const app = createApp({ sap, log: () => {}, catalog: loadCatalog(), toolset: "generic", rateLimitPerMinute: 0 });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const client = new Client({ name: "demo", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));

const recorded: unknown[] = [];
try {
  for (const s of scenarios) {
    console.log(`\n\u001b[1m${s.question}\u001b[0m`);
    const outputs: Record<string, unknown>[] = [];
    const steps: unknown[] = [];
    for (const step of s.steps) {
      const args = typeof step.args === "function" ? step.args(outputs) : step.args;
      const res = await client.callTool({ name: step.tool, arguments: args });
      const text = (res.content as Array<{ text: string }>)[0].text;
      const out = res.isError ? { error: text } : (JSON.parse(text) as Record<string, unknown>);
      outputs.push(out);
      steps.push({ tool: step.tool, args, result: out });
      console.log(`  ${step.tool} ${JSON.stringify(args)}`);
      if (out.error) console.log(`    error: ${out.error}`);
      else if (step.tool === "sap_lookup") console.log(`    ${(out.matches as unknown[]).length} match(es): ${JSON.stringify(out.matches)}`);
      else console.log(`    filter: ${out.filter} | ${out.returned} rows${out.total_matches !== undefined ? ` of ${out.total_matches}` : ""} | ${out.source}`);
    }
    recorded.push({ id: s.id, question: s.question, steps });
  }
} finally {
  await client.close();
  server.close();
}

if (recordFile) {
  writeFileSync(recordFile, JSON.stringify({ recordedAt: new Date().toISOString().slice(0, 10), system: "SAP S/4HANA Cloud sandbox (public demo data)", scenarios: recorded }, null, 2) + "\n");
  console.log(`\nRecorded to ${recordFile}`);
}
