import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { InputError } from "./odata.js";
import { SapError, type SapClient } from "./sap.js";
import { searchSuppliers, searchSuppliersInput } from "./tools/suppliers.js";
import { getPurchaseOrders, getPurchaseOrdersInput } from "./tools/purchaseOrders.js";
import { getSalesOrders, getSalesOrdersInput } from "./tools/salesOrders.js";
import { changeDeliveryDate, changeDeliveryDateInput } from "./tools/changeDeliveryDate.js";
import type { SapWriter } from "./sapWrite.js";
import { z } from "zod";
import type { Catalog, FilterInput } from "./catalog/types.js";
import { describeDataset, listDatasets, lookup, query } from "./query/engine.js";
import { OPS } from "./query/compile.js";
import { AGGS, BUCKETS, CHARTS, analyze, type AnalyzeRequest } from "./analytics/analyze.js";
import { adaptiveCard, toCsv, vegaLiteSpec } from "./analytics/chart.js";
import { renderSvg, svgToPng } from "./analytics/render.js";

// Read tools say so in their annotations. Clients (Copilot Studio, Claude, VS Code) can see this.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
// The one write tool. It overwrites a value in SAP, so clients should ask before running it.
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

/** Writes are off unless a SapWriter is given (ALLOW_WRITES=true). */
export interface WriteOptions { writer: SapWriter; confirmSecret: string }

/** Run a tool and turn the result or a known error into an MCP tool result. */
export async function runTool(fn: () => Promise<unknown>, log: (line: string) => void, tool: string, wrap = true): Promise<CallToolResult> {
  const started = Date.now();
  try {
    const data = await fn();
    const count = Array.isArray(data) ? data.length : typeof (data as { returned?: number })?.returned === "number" ? (data as { returned: number }).returned : 1;
    // Log which tool ran and how long it took. Never log the data itself.
    log(`tool=${tool} ok rows=${count} ms=${Date.now() - started}`);
    // Fixed tools wrap their output in { results }. Generic tools already carry their own shape.
    const result = !wrap ? data : Array.isArray(data) && data.length === 0 ? { results: [], note: "No matching records in SAP." } : { results: data };
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  } catch (err) {
    const known = err instanceof InputError || err instanceof SapError;
    log(`tool=${tool} error=${known ? err.constructor.name : "Unexpected"} ms=${Date.now() - started}`);
    const message = known ? err.message : "Unexpected error while talking to SAP.";
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

// Flat, Copilot Studio-safe input schemas: no $ref, one type per field, no exclusiveMinimum.
const filterSchema = z.object({
  field: z.string().describe("Field name from sap_describe_dataset (SAP name, label or synonym)."),
  op: z.string().describe(`One of: ${OPS.join(", ")}. Dates: use between with value and to.`),
  value: z.string().optional().describe("The value. Dates as YYYY-MM-DD or words like today, today-30d, startOfMonth, endOfWeek."),
  values: z.array(z.string()).optional().describe("Only for op 'in': the list of values (max 25)."),
  to: z.string().optional().describe("Only for op 'between': the end value."),
});

const queryInput = {
  dataset: z.string().describe("Dataset id from sap_list_datasets, e.g. purchase_orders."),
  filters: z.array(filterSchema).optional().describe("Conditions, all must match (AND). Leave empty for no filter."),
  filters_json: z.string().optional().describe("Alternative to filters: the same list as a JSON string. Use only if your client cannot send lists of objects."),
  select: z.array(z.string()).optional().describe("Fields to return. Leave empty for the dataset's default fields."),
  order_by: z.string().optional().describe("Field and direction, e.g. 'PurchaseOrderDate desc'."),
  top: z.number().int().min(0).max(200).optional().describe("Max rows (default 20, capped per dataset). Use 0 with include_total to only count."),
  include_total: z.boolean().optional().describe("Also return how many rows match in total."),
};

/** Accept filters as a list or as a JSON string (some MCP clients flatten nested inputs). */
export function readFilters(args: { filters?: FilterInput[]; filters_json?: string }): FilterInput[] | undefined {
  if (args.filters?.length) return args.filters;
  if (!args.filters_json) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(args.filters_json);
  } catch {
    throw new InputError('filters_json is not valid JSON. Example: [{"field":"Supplier","op":"eq","value":"17300001"}]');
  }
  if (!Array.isArray(parsed)) throw new InputError("filters_json must be a JSON list of filter objects.");
  return parsed as FilterInput[];
}

/** Which tool sets to register. "generic" = catalog tools (default), "fixed" = the original per-question tools. */
export type Toolset = "generic" | "fixed" | "both";

export function createMcpServer(
  sap: SapClient,
  log: (line: string) => void = () => {},
  write?: WriteOptions,
  opts: { catalog?: Catalog; toolset?: Toolset } = {},
): McpServer {
  const server = new McpServer({ name: "forthmark-odata-mcp", version: "0.3.0" });
  const toolset = opts.toolset ?? (opts.catalog ? "generic" : "fixed");
  const catalog = opts.catalog;

  if (catalog && toolset !== "fixed") {
    server.registerTool(
      "sap_list_datasets",
      {
        title: "List the SAP data the agent can read",
        description:
          "Start here. Lists every SAP dataset this agent may read (purchase orders, stock, invoices, sales orders...), " +
          "with what each one contains and example questions. Use it to pick the dataset for the user's question.",
        inputSchema: {},
        annotations: { ...READ_ONLY, openWorldHint: false },
      },
      () => runTool(async () => listDatasets(catalog), log, "sap_list_datasets", false),
    );

    server.registerTool(
      "sap_describe_dataset",
      {
        title: "Describe one SAP dataset",
        description:
          "Shows the fields of one dataset: names, meaning, type, allowed operators, code meanings, required filters and example queries. " +
          "Call it before sap_query unless you already know the exact field names.",
        inputSchema: { dataset: z.string().describe("Dataset id from sap_list_datasets.") },
        annotations: { ...READ_ONLY, openWorldHint: false },
      },
      (args) => runTool(async () => describeDataset(catalog, args.dataset), log, "sap_describe_dataset", false),
    );

    server.registerTool(
      "sap_lookup",
      {
        title: "Find an SAP ID from a name",
        description:
          "Turns a name the user said (e.g. a supplier name) into the SAP ID needed by sap_query. " +
          "Use it whenever the user gives a name instead of a number. If several match, ask the user which one.",
        inputSchema: {
          dataset: z.string().describe("Dataset with a lookup, e.g. suppliers."),
          text: z.string().describe("Part of the name or the ID, as the user said it."),
          limit: z.number().int().min(1).max(25).optional().describe("Max matches (default 10)."),
        },
        annotations: READ_ONLY,
      },
      (args) => runTool(async () => lookup(sap, catalog, args), log, `sap_lookup dataset=${safeLog(args.dataset)}`, false),
    );

    server.registerTool(
      "sap_query",
      {
        title: "Query SAP data",
        description:
          "Reads rows from one SAP dataset with structured filters. You never write OData: give dataset, filters " +
          "(field, op, value), optional fields, sort and row limit. The server checks everything and works out dates. " +
          "Answer only from the returned rows, and mention the 'filter' and 'source' so the user can check the answer.",
        inputSchema: queryInput,
        annotations: READ_ONLY,
      },
      (args) => {
        // Log the shape of the query (fields and operators), never the values.
        const shape = (args.filters ?? []).map((f) => `${safeLog(f.field)}:${safeLog(f.op)}`).join(",");
        return runTool(
          async () => query(sap, catalog, { ...args, filters: readFilters(args) }),
          log,
          `sap_query dataset=${safeLog(args.dataset)} filters=${shape || (args.filters_json ? "json" : "none")}`,
          false,
        );
      },
    );
  }

  if (catalog && toolset !== "fixed") {
    server.registerTool(
      "sap_chart",
      {
        title: "Chart SAP data",
        description:
          "Answers 'how much / how many / which is biggest / how did it change' questions with a chart. " +
          "Groups rows of one dataset by a field (or by day/week/month/quarter/year for a date field), adds up a number field " +
          "(or counts rows) and returns: the points, 2-4 facts worked out in code, how many rows the answer is based on, " +
          "a Teams Adaptive Card with a native chart, a Vega-Lite spec and a PNG image. " +
          "Use the facts as given; never compute your own numbers. Always tell the user the coverage line.",
        inputSchema: {
          dataset: z.string().describe("Dataset id from sap_list_datasets, e.g. supplier_invoices."),
          group_by: z.string().describe("Field to group by: an ID or code field, or a date field for a trend over time."),
          time_bucket: z.string().optional().describe(`Only when group_by is a date: one of ${BUCKETS.join(", ")} (default month).`),
          measure: z.string().optional().describe("Number field to add up, e.g. InvoiceGrossAmount. Leave out to count rows."),
          agg: z.string().optional().describe(`One of ${AGGS.join(", ")}. Default: sum with a measure, count without.`),
          times: z.string().optional().describe("Optional number field to multiply the measure by per row first (price x quantity)."),
          filters: z.array(filterSchema).optional().describe("Conditions, all must match (AND)."),
          filters_json: z.string().optional().describe("Alternative to filters: the same list as a JSON string."),
          top: z.number().int().min(1).max(20).optional().describe("Max groups shown (default 10); the rest become 'Other'."),
          chart: z.string().optional().describe(`One of ${CHARTS.join(", ")} (default auto: line for time, bar otherwise).`),
          title: z.string().optional().describe("Chart title in the user's words."),
          max_rows: z.number().int().min(1).max(5000).optional().describe("Most rows to read from SAP (default 1000)."),
          include_image: z.boolean().optional().describe("Return a PNG of the chart (default true)."),
        },
        annotations: READ_ONLY,
      },
      async (args) => {
        const res = await runTool(
          async () => {
            const a = await analyze(sap, catalog, { ...(args as AnalyzeRequest), filters: readFilters(args) });
            return { ...a, adaptive_card: adaptiveCard(a, { powerBiUrl: process.env.POWERBI_REPORT_URL || undefined }), vega_lite: vegaLiteSpec(a), csv: toCsv(a), note: "Numbers are worked out from SAP rows by the server. Repeat them as given." };
          },
          log,
          `sap_chart dataset=${safeLog(args.dataset)} group=${safeLog(args.group_by)}`,
          false,
        );
        if (res.isError || args.include_image === false) return res;
        try {
          const data = JSON.parse((res.content[0] as { text: string }).text) as { vega_lite: Record<string, unknown> };
          const png = svgToPng(await renderSvg(data.vega_lite));
          res.content.push({ type: "image", data: png.toString("base64"), mimeType: "image/png" });
        } catch {
          log("tool=sap_chart image=failed");
        }
        return res;
      },
    );
  }

  if (toolset === "generic" && catalog) {
    if (write) registerWrite(server, write, log);
    return server;
  }

  server.registerTool(
    "search_suppliers",
    {
      title: "Search SAP suppliers",
      description:
        "Look up suppliers in SAP S/4HANA by part of their name or by supplier ID. Returns supplier ID, name, country and city. " +
        "Use this first when the user gives a supplier NAME, to get the supplier ID for other tools.",
      inputSchema: searchSuppliersInput,
      annotations: READ_ONLY,
    },
    (args) => runTool(() => searchSuppliers(sap, args), log, "search_suppliers"),
  );

  server.registerTool(
    "get_purchase_orders",
    {
      title: "Get SAP purchase orders",
      description:
        "Get the latest purchase orders from SAP S/4HANA, newest first, optionally for one supplier ID. " +
        "Returns order number, supplier ID, date, company code, currency and order type.",
      inputSchema: getPurchaseOrdersInput,
      annotations: READ_ONLY,
    },
    (args) => runTool(() => getPurchaseOrders(sap, args), log, "get_purchase_orders"),
  );

  server.registerTool(
    "get_sales_orders",
    {
      title: "Get SAP sales orders and status",
      description:
        "Get sales orders from SAP S/4HANA with their processing and delivery status. " +
        "Give a sales order number for one order, or a customer ID (SoldToParty) for that customer's latest orders.",
      inputSchema: getSalesOrdersInput,
      annotations: READ_ONLY,
    },
    (args) => runTool(() => getSalesOrders(sap, args), log, "get_sales_orders"),
  );

  if (write) registerWrite(server, write, log);

  return server;
}

/** Keep log lines short and free of anything odd a client might send. */
function safeLog(v: unknown): string {
  return String(v ?? "").replace(/[^\w.-]/g, "").slice(0, 40);
}

function registerWrite(server: McpServer, write: WriteOptions, log: (line: string) => void) {
  {
    server.registerTool(
      "change_po_delivery_date",
      {
        title: "Change the delivery date on an SAP purchase order",
        description:
          "Change the delivery date of one purchase order item in SAP S/4HANA. Two steps: " +
          "1) call WITHOUT confirmationId to get a preview (nothing changes); show it to the user and ask them to confirm. " +
          "2) only after the user says yes, call again with the confirmationId from the preview. Never confirm on the user's behalf.",
        inputSchema: changeDeliveryDateInput,
        annotations: WRITE,
      },
      (args) => runTool(() => changeDeliveryDate(write.writer, write.confirmSecret, args), log, "change_po_delivery_date"),
    );
  }
}
