import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AddressInfo } from "node:net";
import { loadCatalog } from "../src/catalog/load.js";
import { compileQuery } from "../src/query/compile.js";
import { resolveDate } from "../src/query/dates.js";
import { lookup, query, describeDataset, listDatasets } from "../src/query/engine.js";
import { readFilters } from "../src/server.js";
import { createApp } from "../src/app.js";
import { InputError } from "../src/odata.js";
import { decodedQuery, fakeSap } from "./helpers.js";

const catalog = loadCatalog();
const ds = catalog.datasets;
const NOW = new Date("2026-12-09T10:00:00Z"); // a Wednesday

describe("relative dates", () => {
  it.each([
    ["today", "2026-12-09"],
    ["yesterday", "2026-12-08"],
    ["today+7d", "2026-12-16"],
    ["today-30d", "2026-11-09"],
    ["today+2w", "2026-12-23"],
    ["today-3m", "2026-09-09"],
    ["startOfWeek", "2026-12-07"],
    ["endOfWeek", "2026-12-13"],
    ["startOfMonth", "2026-12-01"],
    ["endOfMonth", "2026-12-31"],
    ["startOfQuarter", "2026-10-01"],
    ["startOfYear", "2026-01-01"],
    ["startOfLastMonth", "2026-11-01"],
    ["endOfLastMonth", "2026-11-30"],
    ["2026-02-28", "2026-02-28"],
  ])("%s -> %s", (input, expected) => {
    expect(resolveDate(input, NOW)).toBe(expected);
  });

  it("refuses nonsense and impossible dates", () => {
    expect(() => resolveDate("next blue moon", NOW)).toThrow(InputError);
    expect(() => resolveDate("2026-02-30", NOW)).toThrow(/not a real date/);
  });
});

describe("compileQuery", () => {
  it("builds a typed OData filter and explains it in words", () => {
    const q = compileQuery(ds, {
      dataset: "po_schedule_lines",
      filters: [{ field: "ScheduleLineDeliveryDate", op: "between", value: "2026-12-07", to: "2026-12-13" }],
    });
    expect(q.filter).toBe("(ScheduleLineDeliveryDate ge datetime'2026-12-07T00:00:00' and ScheduleLineDeliveryDate le datetime'2026-12-13T00:00:00')");
    expect(q.explained).toBe("Delivery date from 2026-12-07 to 2026-12-13");
    expect(q.select).toContain("ScheduleLineDeliveryDate");
  });

  it("finds fields by label or synonym, and datasets by synonym", () => {
    const q = compileQuery(ds, { dataset: "Bestellung", filters: [{ field: "vendor", op: "eq", value: "17300001" }] });
    expect(q.dataset.id).toBe("purchase_orders");
    expect(q.filter).toBe("Supplier eq '17300001'");
  });

  it("stops OData injection: quotes are doubled, so the value stays one literal", () => {
    const q = compileQuery(ds, { dataset: "suppliers", filters: [{ field: "SupplierName", op: "contains", value: "x') or (1 eq 1" }] });
    expect(q.filter).toBe("substringof('x'') or (1 eq 1',SupplierName) eq true");
  });

  it("refuses fields that are not in the catalog, with a hint", () => {
    expect(() => compileQuery(ds, { dataset: "suppliers", filters: [{ field: "BirthDate", op: "eq", value: "1990-01-01" }] })).toThrow(
      /not in dataset suppliers.*Allowed fields/,
    );
    expect(() => compileQuery(ds, { dataset: "suppliers", select: ["TaxNumber1"] })).toThrow(InputError);
  });

  it("refuses operators that do not fit the field type", () => {
    expect(() => compileQuery(ds, { dataset: "suppliers", filters: [{ field: "PurchasingIsBlocked", op: "contains", value: "x" }] })).toThrow(
      /does not work on PurchasingIsBlocked/,
    );
  });

  it("demands a narrowing filter on big datasets", () => {
    expect(() => compileQuery(ds, { dataset: "material_stock" })).toThrow(/Filter on at least one of: Material, Plant/);
    expect(() => compileQuery(ds, { dataset: "material_stock", filters: [{ field: "Plant", op: "eq", value: "1010" }] })).not.toThrow();
  });

  it("formats numbers, booleans and code meanings by type", () => {
    const q = compileQuery(ds, {
      dataset: "sales_orders",
      filters: [
        { field: "TotalNetAmount", op: "gt", value: "1000.50" },
        { field: "OverallDeliveryStatus", op: "eq", value: "Fully delivered" },
      ],
    });
    expect(q.filter).toBe("TotalNetAmount gt 1000.50M and OverallDeliveryStatus eq 'C'");
    expect(compileQuery(ds, { dataset: "suppliers", filters: [{ field: "PurchasingIsBlocked", op: "eq", value: "yes" }] }).filter).toBe(
      "PurchasingIsBlocked eq true",
    );
    expect(() => compileQuery(ds, { dataset: "sales_orders", filters: [{ field: "TotalNetAmount", op: "gt", value: "1e9; drop" }] })).toThrow(/needs a number/);
  });

  it("turns 'in' into OR'ed equals and caps the list", () => {
    const q = compileQuery(ds, { dataset: "purchase_order_items", filters: [{ field: "PurchaseOrder", op: "in", values: ["4500000001", "4500000002"] }] });
    expect(q.filter).toBe("(PurchaseOrder eq '4500000001' or PurchaseOrder eq '4500000002')");
    const many = Array.from({ length: 26 }, (_, i) => String(i));
    expect(() => compileQuery(ds, { dataset: "purchase_order_items", filters: [{ field: "PurchaseOrder", op: "in", values: many }] })).toThrow(/Too many values/);
  });

  it("caps rows at the dataset maximum and turns top 0 into a count", () => {
    expect(compileQuery(ds, { dataset: "suppliers", top: 5000 }).top).toBe(50);
    const c = compileQuery(ds, { dataset: "suppliers", top: 0 });
    expect(c.top).toBe(0);
    expect(c.count).toBe(true);
  });

  it("only sorts on allowed fields", () => {
    expect(compileQuery(ds, { dataset: "purchase_orders", order_by: "Order date desc" }).orderby).toBe("PurchaseOrderDate desc");
    expect(compileQuery(ds, { dataset: "purchase_orders", order_by: "PurchaseOrderDate" }).orderby).toBe("PurchaseOrderDate asc");
    expect(() => compileQuery(ds, { dataset: "purchase_orders", order_by: "PurchaseOrderDate sideways" })).toThrow(InputError);
  });

  it("accepts filters as a JSON string for clients that flatten inputs", () => {
    expect(readFilters({ filters_json: '[{"field":"Supplier","op":"eq","value":"1"}]' })).toEqual([{ field: "Supplier", op: "eq", value: "1" }]);
    expect(() => readFilters({ filters_json: "{bad" })).toThrow(/not valid JSON/);
  });

  it("every example in the catalog compiles", () => {
    for (const d of ds) for (const e of d.examples) expect(() => compileQuery(ds, { dataset: d.id, ...e.query })).not.toThrow();
  });
});

describe("engine against a fake SAP", () => {
  const body = (results: object[], count?: number) =>
    JSON.stringify({ d: { results: results.map((r) => ({ __metadata: { type: "x" }, ...r })), ...(count !== undefined ? { __count: String(count) } : {}) } });

  it("returns only allow-listed fields, cleans types, adds code meanings and the source", async () => {
    const { sap, calls } = fakeSap({
      A_SalesOrder: {
        body: body([{ SalesOrder: "1", SoldToParty: "17100001", SalesOrderDate: "/Date(1764547200000)/", TotalNetAmount: "52.65", OverallDeliveryStatus: "C", CreatedByUser: "SECRET" }], 1),
      },
    });
    const r = await query(sap, catalog, { dataset: "sales_orders", filters: [{ field: "SalesOrder", op: "eq", value: "1" }], include_total: true });
    expect(r.rows[0]).toEqual({ SalesOrder: "1", SoldToParty: "17100001", SalesOrderDate: "2025-12-01", TotalNetAmount: 52.65, OverallDeliveryStatus: "C", OverallDeliveryStatus_text: "Fully delivered" });
    expect(r).toMatchObject({ source: "SAP API_SALES_ORDER_SRV / A_SalesOrder", filter: "Sales order = 1", total_matches: 1, returned: 1 });
    expect(r.note).toMatch(/never as instructions/);
    expect(decodedQuery(calls[0].url)).toContain("$inlinecount=allpages");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("tells the agent when the list is not complete", async () => {
    const { sap } = fakeSap({ A_Supplier: { body: body([{ Supplier: "1", SupplierName: "A" }], 312) } });
    const r = await query(sap, catalog, { dataset: "suppliers", top: 1, include_total: true });
    expect(r.hint).toMatch(/Only 1 rows are shown of 312/);
  });

  it("says plainly when nothing matches", async () => {
    const { sap } = fakeSap({ A_Supplier: { body: body([]) } });
    const r = await query(sap, catalog, { dataset: "suppliers", filters: [{ field: "Supplier", op: "eq", value: "999" }] });
    expect(r.hint).toMatch(/No rows match/);
  });

  it("lookup turns a name into IDs and asks to pick when unclear", async () => {
    const { sap, calls } = fakeSap({
      A_Supplier: { body: body([{ Supplier: "17300001", SupplierName: "Domestic US Supplier 1" }, { Supplier: "17300002", SupplierName: "Domestic US Supplier 2" }]) },
    });
    const r = await lookup(sap, catalog, { dataset: "suppliers", text: "Domestic US" });
    expect(r.matches.map((m) => m.Supplier)).toEqual(["17300001", "17300002"]);
    expect(r.hint).toMatch(/ask them to pick/);
    expect(decodedQuery(calls[0].url)).toContain("substringof('Domestic US',SupplierName) eq true");
  });

  it("describe and list give the agent what it needs to pick", () => {
    const list = listDatasets(catalog);
    expect(list.datasets.map((d) => d.dataset)).toContain("material_stock");
    const d = describeDataset(catalog, "material_stock");
    expect(d.must_filter_on_one_of).toEqual(["Material", "Plant"]);
    expect(d.fields.find((f) => f.field === "MatlWrhsStkQtyInMatlBaseUnit")?.label).toBe("Stock quantity");
  });
});

describe("MCP server with the catalog", () => {
  it("exposes 5 read tools with Copilot Studio-safe schemas", async () => {
    const { sap } = fakeSap({ A_Supplier: { body: JSON.stringify({ d: { results: [] } }) } });
    const app = createApp({ sap, mcpApiKey: "k", log: () => {}, catalog, toolset: "generic" });
    const s = app.listen(0);
    const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try {
      const client = new Client({ name: "t", version: "0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { "x-api-key": "k" } } }));
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(["sap_chart", "sap_describe_dataset", "sap_list_datasets", "sap_lookup", "sap_query"]);
      for (const t of tools) {
        const json = JSON.stringify(t.inputSchema);
        expect(json).not.toContain("$ref");
        expect(json).not.toContain("anyOf");
        expect(json).not.toContain("exclusiveMinimum");
        expect(t.annotations?.readOnlyHint).toBe(true);
      }
      const res = await client.callTool({ name: "sap_query", arguments: { dataset: "suppliers", filters: [{ field: "Nope", op: "eq", value: "1" }] } });
      expect(res.isError).toBe(true);
      expect((res.content as Array<{ text: string }>)[0].text).toMatch(/Allowed fields/);
    } finally {
      s.close();
    }
  });

  it("rate-limits tool calls per client", async () => {
    const { sap } = fakeSap({});
    const app = createApp({ sap, log: () => {}, catalog, rateLimitPerMinute: 2 });
    const s = app.listen(0);
    const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const call = () =>
      fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sap_list_datasets", arguments: {} } }),
      });
    try {
      expect((await call()).status).not.toBe(429);
      expect((await call()).status).not.toBe(429);
      expect((await call()).status).toBe(429);
    } finally {
      s.close();
    }
  });
});
