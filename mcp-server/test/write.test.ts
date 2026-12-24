import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createSapMock, MOCK_SERVICE_PATH, type MockState } from "../src/mock/sapMock.js";
import { SapWriter } from "../src/sapWrite.js";
import { SapClient, SapError } from "../src/sap.js";
import { InputError } from "../src/odata.js";
import { changeDeliveryDate } from "../src/tools/changeDeliveryDate.js";
import { createApp } from "../src/app.js";

const SECRET = "test-secret";
const TODAY = "2026-12-08";
let mock: Server;
let state: MockState;
let sapBase: string;
let writer: SapWriter;

const listen = async (app: { listen: (p: number) => Server }) => {
  const s = app.listen(0);
  await new Promise((r) => s.once("listening", r));
  return { s, base: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
};

beforeEach(async () => {
  const m = createSapMock();
  state = m.state;
  const { s, base } = await listen(m.app);
  mock = s;
  sapBase = `${base}/sap/opu/odata/sap`;
  writer = new SapWriter({ baseUrl: sapBase });
});
afterEach(() => new Promise<void>((r) => mock.close(() => r())));

const line = (po: string) => state.lines.find((l) => l.PurchasingDocument === po)!;
const lineUrl = (po: string) => `${sapBase}/API_PURCHASEORDER_PROCESS_SRV/A_PurchaseOrderScheduleLine(PurchasingDocument='${po}',PurchasingDocumentItem='10',ScheduleLine='1')`;

describe("SAP mock behaves like SAP for writes", () => {
  it("refuses a PATCH without a CSRF token", async () => {
    const res = await fetch(lineUrl("4500000101"), { method: "PATCH", headers: { "content-type": "application/json", "if-match": 'W/"v1"' }, body: JSON.stringify({ ScheduleLineDeliveryDate: "/Date(1766188800000)/" }) });
    expect(res.status).toBe(403);
    expect(res.headers.get("x-csrf-token")).toBe("Required");
    expect(line("4500000101").ScheduleLineDeliveryDate).toBe("2026-12-12");
  });

  it("needs If-Match and refuses a stale ETag", async () => {
    const get = await fetch(lineUrl("4500000101"), { headers: { "x-csrf-token": "Fetch" } });
    const headers = { "content-type": "application/json", "x-csrf-token": get.headers.get("x-csrf-token")!, cookie: get.headers.get("set-cookie")!.split(";")[0] };
    const body = JSON.stringify({ ScheduleLineDeliveryDate: "/Date(1766188800000)/" });
    expect((await fetch(lineUrl("4500000101"), { method: "PATCH", headers, body })).status).toBe(428);
    expect((await fetch(lineUrl("4500000101"), { method: "PATCH", headers: { ...headers, "if-match": 'W/"v9"' }, body })).status).toBe(412);
    expect(state.changes).toHaveLength(0);
  });
});

describe("change_po_delivery_date", () => {
  it("first call only previews: nothing changes in SAP", async () => {
    const res = await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20" }, TODAY);
    expect(res).toMatchObject({ status: "needs_confirmation", currentDeliveryDate: "2026-12-12", newDeliveryDate: "2026-12-20" });
    expect(line("4500000101").ScheduleLineDeliveryDate).toBe("2026-12-12");
    expect(state.changes).toHaveLength(0);
  });

  it("changes SAP with the confirmationId from the preview, and logs it", async () => {
    const preview = await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20" }, TODAY);
    if (preview.status !== "needs_confirmation") throw new Error("expected preview");
    const done = await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20", confirmationId: preview.confirmationId }, TODAY);
    expect(done).toEqual({ status: "changed", purchaseOrder: "4500000101", item: "10", before: "2026-12-12", after: "2026-12-20" });
    expect(line("4500000101").ScheduleLineDeliveryDate).toBe("2026-12-20");
    expect(state.changes).toEqual([expect.objectContaining({ object: "PO 4500000101 item 10", before: "2026-12-12", after: "2026-12-20" })]);
  });

  it("refuses a made-up or reused confirmationId for a different change", async () => {
    const preview = await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20" }, TODAY);
    if (preview.status !== "needs_confirmation") throw new Error("expected preview");
    await expect(changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-28", confirmationId: preview.confirmationId }, TODAY)).rejects.toThrow(InputError);
    await expect(changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000102", newDeliveryDate: "2026-12-20", confirmationId: preview.confirmationId }, TODAY)).rejects.toThrow(InputError);
    await expect(changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20", confirmationId: "yes" }, TODAY)).rejects.toThrow(InputError);
    await expect(changeDeliveryDate(writer, "other-secret", { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20", confirmationId: preview.confirmationId }, TODAY)).rejects.toThrow(InputError);
    expect(state.changes).toHaveLength(0);
  });

  it("does not overwrite a change someone made after the preview", async () => {
    const preview = await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20" }, TODAY);
    if (preview.status !== "needs_confirmation") throw new Error("expected preview");
    await writer.changeDeliveryDate("4500000101", "10", "2026-12-15", (await writer.readScheduleLine("4500000101", "10")).info.etag); // a colleague
    const err = await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-20", confirmationId: preview.confirmationId }, TODAY).catch((e) => e);
    expect(err).toBeInstanceOf(SapError);
    expect((err as SapError).status).toBe(412);
    expect(line("4500000101").ScheduleLineDeliveryDate).toBe("2026-12-15");
  });

  it("checks dates and IDs before calling SAP", async () => {
    for (const d of ["2026-12-01", "20-12-2026", "2026-02-30", "tomorrow"]) {
      await expect(changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: d }, TODAY)).rejects.toThrow(InputError);
    }
    await expect(changeDeliveryDate(writer, SECRET, { purchaseOrder: "45' or 1 eq 1", newDeliveryDate: "2026-12-20" }, TODAY)).rejects.toThrow(InputError);
  });

  it("says when there is nothing to change, and when the order does not exist", async () => {
    expect(await changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500000101", newDeliveryDate: "2026-12-12" }, TODAY)).toMatchObject({ status: "no_change" });
    await expect(changeDeliveryDate(writer, SECRET, { purchaseOrder: "4500009999", newDeliveryDate: "2026-12-20" }, TODAY)).rejects.toThrow(/not found/);
  });
});

describe("MCP server with writes on (against the mock)", () => {
  it("lists the write tool as destructive and runs preview + confirm end to end", async () => {
    const app = createApp({ sap: new SapClient({ baseUrl: sapBase }), mcpApiKey: "k", log: () => {}, write: { writer, confirmSecret: SECRET } });
    const { s, base } = await listen(app);
    const client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { "x-api-key": "k" } } }));
    const { tools } = await client.listTools();
    const w = tools.find((t) => t.name === "change_po_delivery_date")!;
    expect(tools).toHaveLength(4);
    expect(w.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });

    const text = async (args: Record<string, unknown>) => JSON.parse(((await client.callTool({ name: "change_po_delivery_date", arguments: args })).content as Array<{ text: string }>)[0].text).results;
    const preview = await text({ purchaseOrder: "4500000103", newDeliveryDate: "2027-01-10" });
    expect(preview.status).toBe("needs_confirmation");
    const done = await text({ purchaseOrder: "4500000103", newDeliveryDate: "2027-01-10", confirmationId: preview.confirmationId });
    expect(done).toMatchObject({ status: "changed", before: "2026-12-16", after: "2027-01-10" });

    const pos = JSON.parse(((await client.callTool({ name: "get_purchase_orders", arguments: { limit: 2 } })).content as Array<{ text: string }>)[0].text).results;
    expect(pos[0].purchaseOrder).toBe("4500000105");
    await client.close();
    await new Promise<void>((r) => s.close(() => r()));
  });
});

it("mock lives under the real SAP service path", () => {
  expect(MOCK_SERVICE_PATH).toBe("/sap/opu/odata/sap/API_PURCHASEORDER_PROCESS_SRV");
});
