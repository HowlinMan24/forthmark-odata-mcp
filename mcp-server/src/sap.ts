// Tiny SAP OData v2 client. Read-only by design: it only ever sends GET.
// There is no method here that can POST, PATCH, PUT or DELETE.

import { buildQueryString, type ODataQuery } from "./odata.js";

export class SapError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface SapClientOptions {
  baseUrl: string; // e.g. https://sandbox.api.sap.com/s4hanacloud/sap/opu/odata/sap
  apiKey?: string; // SAP Business Accelerator Hub sandbox key (header "APIKey")
  timeoutMs?: number;
  fetchImpl?: typeof fetch; // injectable for tests
}

export type Row = Record<string, unknown>;

export class SapClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: SapClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** GET an entity set and return the flattened rows (d.results). */
  async list(service: string, entitySet: string, query: ODataQuery): Promise<Row[]> {
    return (await this.query(service, entitySet, query)).rows;
  }

  /** GET an entity set: rows, plus the total count when asked for, plus whether SAP has more. */
  async query(service: string, entitySet: string, query: ODataQuery): Promise<{ rows: Row[]; total?: number; more: boolean }> {
    const url = `${this.baseUrl}/${service}/${entitySet}?${buildQueryString(query)}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.opts.apiKey) headers.APIKey = this.opts.apiKey;

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new SapError(timedOut ? "SAP did not answer in time." : "SAP is not reachable.");
    }

    if (res.status === 401 || res.status === 403) {
      throw new SapError("SAP refused the request (check the API key or the user's SAP permissions).", res.status);
    }
    if (res.status === 404) throw new SapError("SAP API path not found.", 404);
    if (!res.ok) throw new SapError(await sapMessage(res), res.status);

    const body = (await res.json()) as { d?: { results?: Row[]; __count?: string; __next?: string } | Row };
    const d = body.d;
    if (!d) return { rows: [], more: false };
    const list = d as { results?: Row[]; __count?: string; __next?: string };
    if (Array.isArray(list.results)) {
      const rows = list.results.map(stripMetadata);
      const total = list.__count !== undefined ? Number(list.__count) : undefined;
      const more = Boolean(list.__next) || (total !== undefined && total > rows.length);
      return { rows, total, more };
    }
    return { rows: [stripMetadata(d as Row)], more: false };
  }
}

/** Turn an SAP error body into one short line the agent can act on. Never includes stack traces. */
async function sapMessage(res: Response): Promise<string> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: { message?: { value?: string } | string } };
    const m = body.error?.message;
    detail = (typeof m === "string" ? m : m?.value ?? "").slice(0, 200);
  } catch {
    // not JSON
  }
  if (res.status === 400) {
    return `SAP could not run this query${detail ? `: ${detail}` : ""}. Check field names and values with sap_describe_dataset, or use fewer filters.`;
  }
  return `SAP returned an error (HTTP ${res.status})${detail ? `: ${detail}` : ""}.`;
}

/** Remove OData noise (__metadata, deferred navigation links) so the AI sees only data. */
function stripMetadata(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "__metadata") continue;
    if (v && typeof v === "object" && "__deferred" in (v as object)) continue;
    out[k] = v;
  }
  return out;
}
