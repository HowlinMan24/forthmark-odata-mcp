// A small MOCK of SAP S/4HANA's purchase order OData v2 API (API_PURCHASEORDER_PROCESS_SRV).
// SAP's public sandbox only allows reading, so this mock lets us show a real write flow end to end.
// It behaves like SAP where it matters for writes:
//   1. A GET with "x-csrf-token: Fetch" returns a token and a session cookie.
//   2. PATCH needs that token + cookie, else 403 "CSRF token validation failed".
//   3. PATCH needs If-Match with the current ETag, else 428 (missing) or 412 (someone changed it first).
// All data is made up (company "Contoso Manufacturing"). It is not SAP data and not client data.

import { randomBytes } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";

export const MOCK_SERVICE_PATH = "/sap/opu/odata/sap/API_PURCHASEORDER_PROCESS_SRV";

interface PO { PurchaseOrder: string; Supplier: string; PurchaseOrderDate: string; CompanyCode: string; DocumentCurrency: string; PurchaseOrderType: string }
interface ScheduleLine { PurchasingDocument: string; PurchasingDocumentItem: string; ScheduleLine: string; ScheduleLineDeliveryDate: string; ScheduleLineOrderQuantity: string; version: number }
export interface ChangeLogEntry { at: string; object: string; field: string; before: string; after: string }

export interface MockState { pos: PO[]; lines: ScheduleLine[]; changes: ChangeLogEntry[] }

export function seedState(): MockState {
  const pos: PO[] = [
    { PurchaseOrder: "4500000101", Supplier: "CONTOSO_S01", PurchaseOrderDate: "2026-12-01", CompanyCode: "1710", DocumentCurrency: "USD", PurchaseOrderType: "NB" },
    { PurchaseOrder: "4500000102", Supplier: "CONTOSO_S02", PurchaseOrderDate: "2026-12-02", CompanyCode: "1710", DocumentCurrency: "USD", PurchaseOrderType: "NB" },
    { PurchaseOrder: "4500000103", Supplier: "CONTOSO_S01", PurchaseOrderDate: "2026-12-03", CompanyCode: "1710", DocumentCurrency: "EUR", PurchaseOrderType: "NB" },
    { PurchaseOrder: "4500000104", Supplier: "CONTOSO_S03", PurchaseOrderDate: "2026-12-04", CompanyCode: "1710", DocumentCurrency: "USD", PurchaseOrderType: "NB" },
    { PurchaseOrder: "4500000105", Supplier: "CONTOSO_S02", PurchaseOrderDate: "2026-12-05", CompanyCode: "1710", DocumentCurrency: "USD", PurchaseOrderType: "NB" },
  ];
  const lines: ScheduleLine[] = pos.map((p, i) => ({
    PurchasingDocument: p.PurchaseOrder, PurchasingDocumentItem: "10", ScheduleLine: "1",
    ScheduleLineDeliveryDate: `2026-12-${String(12 + i * 2).padStart(2, "0")}`, ScheduleLineOrderQuantity: String(50 * (i + 1)), version: 1,
  }));
  return { pos, lines, changes: [] };
}

const toODataDate = (iso: string) => `/Date(${Date.parse(`${iso}T00:00:00Z`)})/`;
const fromODataDate = (v: unknown): string | null => {
  const m = typeof v === "string" ? /\/Date\((-?\d+)\)\//.exec(v) : null;
  return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : null;
};
const etagOf = (l: ScheduleLine) => `W/"v${l.version}"`;
const lineKey = (l: ScheduleLine) => `PurchasingDocument='${l.PurchasingDocument}',PurchasingDocumentItem='${l.PurchasingDocumentItem}',ScheduleLine='${l.ScheduleLine}'`;

/** Very small $filter support: "Field eq 'value'" parts joined by " and ". */
function matches(row: Record<string, unknown>, filter: string | undefined): boolean {
  if (!filter) return true;
  return filter.split(/\s+and\s+/i).every((part) => {
    const m = /^\s*(\w+)\s+eq\s+'([^']*)'\s*$/.exec(part);
    return m ? String(row[m[1]]) === m[2] : false;
  });
}

function sapError(res: Response, status: number, message: string) {
  res.status(status).json({ error: { code: String(status), message: { lang: "en", value: message } } });
}

export function createSapMock(state: MockState = seedState()): { app: Express; state: MockState } {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "20kb" }));
  const sessions = new Map<string, string>(); // cookie -> csrf token

  // CSRF fetch on any GET, like SAP Gateway.
  app.use((req, res, next) => {
    if (req.method === "GET" && String(req.header("x-csrf-token")).toLowerCase() === "fetch") {
      const cookie = randomBytes(12).toString("hex");
      const token = randomBytes(16).toString("base64url");
      sessions.set(cookie, token);
      res.setHeader("x-csrf-token", token);
      res.setHeader("set-cookie", `SAP_SESSIONID_MOCK=${cookie}; Path=/; HttpOnly`);
    }
    next();
  });

  const svc = express.Router();

  svc.get("/A_PurchaseOrder", (req, res) => {
    const top = Math.min(Number(req.query.$top ?? 50) || 50, 50);
    let rows = state.pos.filter((p) => matches(p as unknown as Record<string, unknown>, req.query.$filter as string | undefined));
    if (String(req.query.$orderby ?? "").startsWith("PurchaseOrderDate desc")) rows = [...rows].sort((a, b) => b.PurchaseOrderDate.localeCompare(a.PurchaseOrderDate));
    res.json({ d: { results: rows.slice(0, top).map((p) => ({ __metadata: { type: "A_PurchaseOrderType" }, ...p, PurchaseOrderDate: toODataDate(p.PurchaseOrderDate) })) } });
  });

  const lineOut = (l: ScheduleLine) => ({
    __metadata: { type: "A_PurchaseOrderScheduleLineType", etag: etagOf(l), uri: `A_PurchaseOrderScheduleLine(${lineKey(l)})` },
    PurchasingDocument: l.PurchasingDocument, PurchasingDocumentItem: l.PurchasingDocumentItem, ScheduleLine: l.ScheduleLine,
    ScheduleLineDeliveryDate: toODataDate(l.ScheduleLineDeliveryDate), ScheduleLineOrderQuantity: l.ScheduleLineOrderQuantity,
  });

  svc.get("/A_PurchaseOrderScheduleLine", (req, res) => {
    const rows = state.lines.filter((l) => matches(l as unknown as Record<string, unknown>, req.query.$filter as string | undefined));
    res.json({ d: { results: rows.map(lineOut) } });
  });

  const KEY = /^A_PurchaseOrderScheduleLine\(PurchasingDocument='(\w+)',PurchasingDocumentItem='(\w+)',ScheduleLine='(\w+)'\)$/;
  const findLine = (req: Request) => {
    const m = KEY.exec(decodeURIComponent(req.path.slice(1)));
    return m ? state.lines.find((l) => l.PurchasingDocument === m[1] && l.PurchasingDocumentItem === m[2] && l.ScheduleLine === m[3]) : undefined;
  };

  svc.get(/^\/A_PurchaseOrderScheduleLine\(.*\)$/, (req, res) => {
    const line = findLine(req);
    if (!line) return sapError(res, 404, "Resource not found for segment 'A_PurchaseOrderScheduleLineType'.");
    res.setHeader("etag", etagOf(line));
    res.json({ d: lineOut(line) });
  });

  svc.patch(/^\/A_PurchaseOrderScheduleLine\(.*\)$/, (req, res) => {
    const cookie = /SAP_SESSIONID_MOCK=(\w+)/.exec(req.header("cookie") ?? "")?.[1];
    const token = req.header("x-csrf-token");
    if (!cookie || !token || sessions.get(cookie) !== token) {
      res.setHeader("x-csrf-token", "Required");
      return sapError(res, 403, "CSRF token validation failed");
    }
    const line = findLine(req);
    if (!line) return sapError(res, 404, "Resource not found for segment 'A_PurchaseOrderScheduleLineType'.");
    const ifMatch = req.header("if-match");
    if (!ifMatch) return sapError(res, 428, "Precondition required: send If-Match with the current ETag.");
    if (ifMatch !== etagOf(line)) return sapError(res, 412, "The data was changed by someone else. Read it again.");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const allowed = ["ScheduleLineDeliveryDate"];
    if (Object.keys(body).some((k) => !allowed.includes(k))) return sapError(res, 400, "Only ScheduleLineDeliveryDate can be changed in this mock.");
    const next = fromODataDate(body.ScheduleLineDeliveryDate);
    if (!next) return sapError(res, 400, "ScheduleLineDeliveryDate must be an OData date like /Date(1765497600000)/.");
    state.changes.push({ at: new Date().toISOString(), object: `PO ${line.PurchasingDocument} item ${line.PurchasingDocumentItem}`, field: "Delivery date", before: line.ScheduleLineDeliveryDate, after: next });
    line.ScheduleLineDeliveryDate = next;
    line.version += 1;
    res.setHeader("etag", etagOf(line));
    res.status(204).end();
  });

  app.use(MOCK_SERVICE_PATH, svc);
  // Mock-only: the change log, so a demo can show what was changed and when.
  app.get("/mock/changes", (_req, res) => { res.json({ changes: state.changes }); });
  app.get("/healthz", (_req, res) => { res.json({ ok: true, mock: true }); });
  return { app, state };
}
