// Small helpers for building safe OData v2 queries.
// The AI fills tool inputs, so every value that goes into $filter is checked or escaped here.
// This stops "OData injection" (e.g. a name like "x') or (1 eq 1").

export class InputError extends Error {}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,20}$/;

/** SAP document and partner IDs: letters, digits, "_" and "-", max 20 chars. */
export function safeId(value: string, label = "ID"): string {
  const v = value.trim();
  if (!ID_PATTERN.test(v)) {
    throw new InputError(`${label} "${value}" is not valid. Use only letters and digits (max 20).`);
  }
  return v;
}

/** Escape a free-text value for use inside an OData string literal. */
export function odataString(value: string, maxLength = 60): string {
  const v = value.trim();
  if (v.length === 0) throw new InputError("Search text is empty.");
  if (v.length > maxLength) throw new InputError(`Search text is too long (max ${maxLength}).`);
  // Control characters have no place in a name search.
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new InputError("Search text has invalid characters.");
  return `'${v.replace(/'/g, "''")}'`;
}

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 50;

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

export interface ODataQuery {
  filter?: string;
  select: string[];
  top: number;
  /** Rows to skip, for paging ($skip). */
  skip?: number;
  orderby?: string;
  /** Ask SAP for the total number of matches ($inlinecount=allpages). */
  count?: boolean;
}

/** Build the query string. OData wants spaces as %20, not "+". */
export function buildQueryString(q: ODataQuery): string {
  const parts: string[] = [];
  if (q.filter) parts.push(`$filter=${encodeURIComponent(q.filter)}`);
  parts.push(`$select=${encodeURIComponent(q.select.join(","))}`);
  parts.push(`$top=${q.top}`);
  if (q.skip) parts.push(`$skip=${q.skip}`);
  if (q.orderby) parts.push(`$orderby=${encodeURIComponent(q.orderby)}`);
  if (q.count) parts.push("$inlinecount=allpages");
  parts.push("$format=json");
  return parts.join("&");
}

/** OData v2 JSON dates look like "/Date(1492041600000)/" or "/Date(1492041600000+0000)/". Return YYYY-MM-DD. */
export function parseODataDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /\/Date\((-?\d+)(?:[+-]\d{4})?\)\//.exec(value);
  if (!m) return value.length >= 10 ? value.slice(0, 10) : null;
  return new Date(Number(m[1])).toISOString().slice(0, 10);
}
