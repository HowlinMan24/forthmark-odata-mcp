import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AddressInfo } from "node:net";
import { loadCatalog } from "../src/catalog/load.js";
import { analyze, fmt, setClock } from "../src/analytics/analyze.js";
import { adaptiveCard, toCsv, toMarkdown, vegaLiteSpec } from "../src/analytics/chart.js";
import { renderSvg, svgToPng } from "../src/analytics/render.js";
import { createApp } from "../src/app.js";
import { InputError } from "../src/odata.js";
import { decodedQuery, fakeSap } from "./helpers.js";

const catalog = loadCatalog();
const odataDate = (iso: string) => `/Date(${Date.parse(`${iso}T00:00:00Z`)})/`;
const body = (rows: Record<string, unknown>[], total = rows.length) => JSON.stringify({ d: { results: rows, __count: String(total) } });

const invoices = [
  { InvoicingParty: "S1", InvoiceGrossAmount: "100.00", DocumentCurrency: "EUR" },
  { InvoicingParty: "S1", InvoiceGrossAmount: "50.00", DocumentCurrency: "EUR" },
  { InvoicingParty: "S2", InvoiceGrossAmount: "120.00", DocumentCurrency: "EUR" },
  { InvoicingParty: "S3", InvoiceGrossAmount: "30.00", DocumentCurrency: "EUR" },
  { InvoicingParty: "S4", InvoiceGrossAmount: "10.00", DocumentCurrency: "EUR" },
  { InvoicingParty: "S2", InvoiceGrossAmount: "999.00", DocumentCurrency: "USD" },
];
const suppliers = [
  { Supplier: "S1", SupplierName: "Alpha GmbH" },
  { Supplier: "S2", SupplierName: "Beta AG" },
];

afterEach(() => setClock(() => Date.now()));

describe("sap_chart engine", () => {
  it("adds up per group, never across currencies, and names suppliers", async () => {
    const { sap, calls } = fakeSap({ A_SupplierInvoice: { body: body(invoices) }, A_Supplier: { body: body(suppliers) } });
    const a = await analyze(sap, catalog, { dataset: "supplier_invoices", group_by: "InvoicingParty", measure: "InvoiceGrossAmount", top: 2 });
    expect(a.measure.unit).toBe("EUR");
    expect(a.points).toEqual([
      { key: "S1", label: "Alpha GmbH (S1)", value: 150 },
      { key: "S2", label: "Beta AG (S2)", value: 120 },
      { key: "__other", label: "Other (2)", value: 40 },
    ]);
    expect(a.notes.join(" ")).toMatch(/Left out 1 row in USD/);
    expect(a.insights[0]).toBe('Total: 310 EUR (top 2 shown, the rest in "Other").');
    expect(a.insights[1]).toMatch(/Alpha GmbH \(S1\) with 150 EUR \(48% of the total\)/);
    expect(a.coverage).toMatchObject({ rows_used: 6, total_matches: 6, complete: true });
    // Only the needed fields are read, and the read stays GET.
    expect(decodedQuery(calls[0].url)).toContain("$select=InvoicingParty,InvoiceGrossAmount,DocumentCurrency");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("counts rows when there is no measure", async () => {
    const { sap } = fakeSap({ A_SupplierInvoice: { body: body(invoices) }, A_Supplier: { body: body([]) } });
    const a = await analyze(sap, catalog, { dataset: "supplier_invoices", group_by: "InvoicingParty" });
    expect(a.measure.agg).toBe("count");
    expect(a.points.find((p) => p.key === "S2")?.value).toBe(2);
    expect(a.notes).toEqual([]); // counting ignores currencies
  });

  it("buckets dates, fills empty periods and marks the running one", async () => {
    setClock(() => Date.parse("2026-12-03T12:00:00Z"));
    const rows = [
      { SalesOrderDate: odataDate("2026-12-01"), TotalNetAmount: "10", TransactionCurrency: "USD" },
      { SalesOrderDate: odataDate("2026-12-01"), TotalNetAmount: "5", TransactionCurrency: "USD" },
      { SalesOrderDate: odataDate("2026-12-03"), TotalNetAmount: "1", TransactionCurrency: "USD" },
      { SalesOrderDate: odataDate("2026-11-30"), TotalNetAmount: "20", TransactionCurrency: "USD" },
    ];
    const { sap, calls } = fakeSap({ A_SalesOrder: { body: body(rows) } });
    const a = await analyze(sap, catalog, { dataset: "sales_orders", group_by: "SalesOrderDate", time_bucket: "day", measure: "TotalNetAmount" });
    expect(a.chart).toBe("line");
    expect(a.points.map((p) => [p.key, p.value, Boolean(p.partial)])).toEqual([
      ["2026-11-30", 20, false],
      ["2026-12-01", 15, false],
      ["2026-12-02", 0, false],
      ["2026-12-03", 1, true],
    ]);
    // Comparisons use finished days only: 2 Dec vs 30 Nov, not today's partial number.
    expect(a.insights.join(" ")).toContain("2 Dec vs 30 Nov: -100%");
    expect(a.notes.join(" ")).toMatch(/still running/);
    expect(decodedQuery(calls[0].url)).toContain("$orderby=SalesOrderDate desc");
  });

  it("multiplies price by quantity when asked", async () => {
    const rows = [
      { MaterialGroup: "A", NetPriceAmount: "2", OrderQuantity: "10", DocumentCurrency: "EUR" },
      { MaterialGroup: "B", NetPriceAmount: "5", OrderQuantity: "1", DocumentCurrency: "EUR" },
    ];
    const { sap } = fakeSap({ A_PurchaseOrderItem: { body: body(rows) } });
    const a = await analyze(sap, catalog, { dataset: "purchase_order_items", group_by: "MaterialGroup", measure: "NetPriceAmount", times: "OrderQuantity", filters: [{ field: "Plant", op: "eq", value: "1010" }] });
    expect(a.points.map((p) => p.value)).toEqual([20, 5]);
  });

  it("says plainly when the answer is based on part of the data", async () => {
    const rows = Array.from({ length: 3 }, () => ({ InvoicingParty: "S1", InvoiceGrossAmount: "1", DocumentCurrency: "EUR" }));
    const { sap } = fakeSap({ A_SupplierInvoice: { body: body(rows, 9000) }, A_Supplier: { body: body([]) } });
    const a = await analyze(sap, catalog, { dataset: "supplier_invoices", group_by: "InvoicingParty", measure: "InvoiceGrossAmount", max_rows: 3 });
    expect(a.coverage.complete).toBe(false);
    expect(a.coverage.text).toMatch(/first 3 of 9,000 matching rows/);
  });

  it("keeps the catalog rules: required filters, number measures, known fields", async () => {
    const { sap } = fakeSap({});
    await expect(analyze(sap, catalog, { dataset: "material_stock", group_by: "Plant" })).rejects.toThrow(/Filter on at least one of/);
    await expect(analyze(sap, catalog, { dataset: "supplier_invoices", group_by: "InvoicingParty", measure: "DocumentCurrency" })).rejects.toThrow(InputError);
    await expect(analyze(sap, catalog, { dataset: "supplier_invoices", group_by: "Password" })).rejects.toThrow(/not in dataset/);
    await expect(analyze(sap, catalog, { dataset: "supplier_invoices", group_by: "InvoicingParty", time_bucket: "month" })).rejects.toThrow(/only works when grouping by a date/);
  });
});

describe("outputs for each channel", () => {
  const a = {
    title: "Spend by supplier",
    dataset: "supplier_invoices",
    source: "SAP X / Y",
    filter: "no filter",
    group_by: { field: "InvoicingParty", label: "Supplier" },
    measure: { label: "Total gross amount", agg: "sum" as const, unit: "EUR" },
    chart: "bar" as const,
    points: [{ key: "S1", label: 'Alpha, "the big one"', value: 150 }, { key: "__other", label: "Other (2)", value: 40 }],
    insights: ["Total: 190 EUR."],
    coverage: { rows_used: 6, complete: true, text: "Based on all 6 matching rows." },
    notes: [],
  };

  it("Teams card uses a native chart and an optional Power BI link", () => {
    const card = adaptiveCard(a, { powerBiUrl: "https://app.powerbi.com/x" }) as { version: string; body: Array<{ type: string }>; actions: Array<{ url: string }> };
    expect(card.version).toBe("1.5");
    expect(card.body[1].type).toBe("Chart.HorizontalBar");
    expect(card.actions[0].url).toBe("https://app.powerbi.com/x");
    expect(adaptiveCard({ ...a, chart: "line" }).body).toEqual(expect.arrayContaining([expect.objectContaining({ type: "Chart.Line" })]));
  });

  it("CSV quotes labels safely; Markdown carries the source line", () => {
    expect(toCsv(a)).toBe('Supplier,Total gross amount (EUR)\n"Alpha, ""the big one""",150\nOther (2),40\n');
    expect(toMarkdown(a)).toContain("_SAP X / Y. Filter: no filter. Based on all 6 matching rows._");
  });

  it("renders SVG and PNG in Node", async () => {
    const svg = await renderSvg(vegaLiteSpec(a));
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain("Spend by supplier");
    const png = svgToPng(svg, 400);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  });

  it("formats numbers short", () => {
    expect(fmt(1234)).toBe("1,234");
    expect(fmt(12_345)).toBe("12.3k");
    expect(fmt(4_500_000, "USD")).toBe("4.5M USD");
  });
});

describe("sap_chart over MCP", () => {
  it("returns facts as text and the chart as a PNG image", async () => {
    const { sap } = fakeSap({ A_SupplierInvoice: { body: body(invoices) }, A_Supplier: { body: body(suppliers) } });
    const app = createApp({ sap, log: () => {}, catalog, toolset: "generic", rateLimitPerMinute: 0 });
    const server = app.listen(0);
    const client = new Client({ name: "t", version: "0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`)));
      const tools = await client.listTools();
      expect(tools.tools.find((t) => t.name === "sap_chart")?.annotations?.readOnlyHint).toBe(true);
      const res = await client.callTool({ name: "sap_chart", arguments: { dataset: "supplier_invoices", group_by: "InvoicingParty", measure: "InvoiceGrossAmount" } });
      const content = res.content as Array<{ type: string; text?: string; mimeType?: string }>;
      expect(res.isError).toBeFalsy();
      const data = JSON.parse(content[0].text!);
      expect(data.points[0].label).toBe("Alpha GmbH (S1)");
      expect(data.adaptive_card.type).toBe("AdaptiveCard");
      expect(content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
      const bad = await client.callTool({ name: "sap_chart", arguments: { dataset: "nope", group_by: "x" } });
      expect(bad.isError).toBe(true);
    } finally {
      await client.close();
      server.close();
    }
  });
});
