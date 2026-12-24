// Writes to SAP, kept apart from the read-only SapClient on purpose.
// The MCP server only creates a SapWriter when ALLOW_WRITES=true.
// It follows SAP's OData v2 write rules: fetch a CSRF token + session cookie, then PATCH with If-Match (ETag).

import { SapError } from "./sap.js";

export interface ScheduleLineInfo {
  purchaseOrder: string;
  item: string;
  scheduleLine: string;
  deliveryDate: string; // YYYY-MM-DD
  quantity: string;
  etag: string;
}

export interface SapWriterOptions { baseUrl: string; apiKey?: string; timeoutMs?: number; fetchImpl?: typeof fetch }

const SERVICE = "API_PURCHASEORDER_PROCESS_SRV";

export class SapWriter {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: SapWriterOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  private url(po: string, item: string, line: string) {
    return `${this.baseUrl}/${SERVICE}/A_PurchaseOrderScheduleLine(PurchasingDocument='${po}',PurchasingDocumentItem='${item}',ScheduleLine='${line}')`;
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    const headers = { ...(init.headers as Record<string, string>) };
    if (this.opts.apiKey) headers.APIKey = this.opts.apiKey;
    try {
      return await this.fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new SapError(timedOut ? "SAP did not answer in time." : "SAP is not reachable.");
    }
  }

  /** Read one schedule line. With fetchToken it also returns a CSRF token and session cookie for a later write. */
  async readScheduleLine(po: string, item: string, line = "1", fetchToken = false): Promise<{ info: ScheduleLineInfo; token?: string; cookie?: string }> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (fetchToken) headers["x-csrf-token"] = "Fetch";
    const res = await this.call(`${this.url(po, item, line)}?$format=json`, { method: "GET", headers });
    if (res.status === 404) throw new SapError(`PO ${po} item ${item} was not found in SAP.`, 404);
    if (res.status === 401 || res.status === 403) throw new SapError("SAP refused the request (check the user's SAP permissions).", res.status);
    if (!res.ok) throw new SapError(`SAP returned an error (HTTP ${res.status}).`, res.status);
    const body = (await res.json()) as { d: Record<string, unknown> & { __metadata?: { etag?: string } } };
    const d = body.d;
    const ms = /\/Date\((-?\d+)/.exec(String(d.ScheduleLineDeliveryDate))?.[1];
    const etag = res.headers.get("etag") ?? d.__metadata?.etag;
    if (!ms || !etag) throw new SapError("SAP's answer is missing the delivery date or ETag.");
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] || undefined;
    return {
      info: {
        purchaseOrder: String(d.PurchasingDocument), item: String(d.PurchasingDocumentItem), scheduleLine: String(d.ScheduleLine),
        deliveryDate: new Date(Number(ms)).toISOString().slice(0, 10), quantity: String(d.ScheduleLineOrderQuantity ?? ""), etag,
      },
      token: res.headers.get("x-csrf-token") ?? undefined,
      cookie,
    };
  }

  /** Change the delivery date of one schedule line. Returns the line as read back from SAP after the change. */
  /** ifMatch: the ETag the user saw in the preview. If SAP's data changed since then, SAP answers 412 and nothing changes. */
  async changeDeliveryDate(po: string, item: string, newDate: string, ifMatch: string, line = "1"): Promise<{ before: ScheduleLineInfo; after: ScheduleLineInfo }> {
    const { info: before, token, cookie } = await this.readScheduleLine(po, item, line, true);
    if (!token || !cookie) throw new SapError("SAP did not give a CSRF token. The change was not made.");
    const res = await this.call(this.url(po, item, line), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Accept: "application/json", "x-csrf-token": token, Cookie: cookie, "If-Match": ifMatch },
      body: JSON.stringify({ ScheduleLineDeliveryDate: `/Date(${Date.parse(`${newDate}T00:00:00Z`)})/` }),
    });
    if (res.status === 412) throw new SapError("Someone changed this order in SAP a moment ago. Nothing was changed. Please check it again.", 412);
    if (res.status === 403) throw new SapError("SAP refused the change (CSRF check or missing permission). Nothing was changed.", 403);
    if (res.status !== 204 && !res.ok) throw new SapError(`SAP did not accept the change (HTTP ${res.status}). Nothing was changed.`, res.status);
    const { info: after } = await this.readScheduleLine(po, item, line);
    return { before, after };
  }
}
