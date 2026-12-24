import { describe, expect, it } from "vitest";
import { SapClient, SapError } from "../src/sap.js";
import { fakeSap, fixture } from "./helpers.js";

describe("SapClient", () => {
  it("sends only GET with the APIKey header and flattens d.results", async () => {
    const { sap, calls } = fakeSap({ A_Supplier: { body: fixture("suppliers") } });
    const rows = await sap.list("API_BUSINESS_PARTNER", "A_Supplier", { select: ["Supplier"], top: 2 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ Supplier: "17300001", SupplierName: "Domestic US Supplier 1" }); // metadata + deferred links removed
    expect(calls[0].method).toBe("GET");
    expect(calls[0].headers.APIKey).toBe("test-key");
    expect(calls[0].url.startsWith("https://sap.example/odata/sap/API_BUSINESS_PARTNER/A_Supplier?")).toBe(true);
  });

  it("has no write methods at all", () => {
    const proto = Object.getOwnPropertyNames(SapClient.prototype);
    expect(proto.sort()).toEqual(["constructor", "list", "query"]);
  });

  it.each([
    [401, /API key/],
    [403, /API key/],
    [404, /not found/],
    [500, /HTTP 500/],
  ])("maps HTTP %i to a clear error", async (status, msg) => {
    const { sap } = fakeSap({ A_Supplier: { status, body: "{}" } });
    await expect(sap.list("S", "A_Supplier", { select: ["X"], top: 1 })).rejects.toThrow(msg);
  });

  it("maps a timeout to a clear error", async () => {
    const fetchImpl = (async (_u: unknown, init?: RequestInit) =>
      new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    const sap = new SapClient({ baseUrl: "https://sap.example", timeoutMs: 20, fetchImpl });
    await expect(sap.list("S", "E", { select: ["X"], top: 1 })).rejects.toThrow(new SapError("SAP did not answer in time."));
  });

  it("handles a single-entity response", async () => {
    const { sap } = fakeSap({ E: { body: JSON.stringify({ d: { __metadata: {}, A: 1 } }) } });
    expect(await sap.list("S", "E", { select: ["A"], top: 1 })).toEqual([{ A: 1 }]);
  });
});
