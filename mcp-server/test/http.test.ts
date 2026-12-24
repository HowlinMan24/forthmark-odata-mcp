import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app.js";
import { fakeSap, fixture } from "./helpers.js";

const KEY = "local-test-key";
let server: Server;
let base: string;
const logs: string[] = [];

beforeAll(async () => {
  const { sap } = fakeSap({
    A_Supplier: { body: fixture("suppliers") },
    A_BusinessPartnerAddress: { body: fixture("addresses") },
    A_PurchaseOrder: { status: 401 },
  });
  const app = createApp({ sap, mcpApiKey: KEY, log: (l) => logs.push(l) });
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function connect(key?: string) {
  const client = new Client({ name: "test", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: key ? { "x-api-key": key } : {} },
  });
  await client.connect(transport);
  return client;
}

describe("HTTP MCP endpoint", () => {
  it("health check needs no key", async () => {
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
  });

  it("refuses calls without the right key", async () => {
    for (const key of [undefined, "wrong"]) {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(key ? { "x-api-key": key } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(res.status).toBe(401);
    }
  });

  it("lists exactly 3 read-only tools", async () => {
    const client = await connect(KEY);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_purchase_orders", "get_sales_orders", "search_suppliers"]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
    }
    await client.close();
  });

  it("calls a tool end to end", async () => {
    const client = await connect(KEY);
    const res = await client.callTool({ name: "search_suppliers", arguments: { name: "Domestic" } });
    const text = (res.content as Array<{ text: string }>)[0].text;
    expect(JSON.parse(text).results[0]).toMatchObject({ supplierId: "17300001", country: "US" });
    await client.close();
  });

  it("returns SAP errors as tool errors and logs no data", async () => {
    const client = await connect(KEY);
    const res = await client.callTool({ name: "get_purchase_orders", arguments: {} });
    expect(res.isError).toBe(true);
    expect((res.content as Array<{ text: string }>)[0].text).toMatch(/API key/);
    await client.close();
    expect(logs.join("\n")).not.toContain("Domestic US Supplier");
    expect(logs.some((l) => l.includes("tool=get_purchase_orders error=SapError"))).toBe(true);
  });
});
