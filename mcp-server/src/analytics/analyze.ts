// Analytics over SAP data: group, add up, and say what the numbers show.
//
// SAP's OData V2 APIs cannot group or sum on the server, so we read the matching rows
// (paged, capped) and aggregate here, in code. The model never does arithmetic.
// Every answer says how many rows it is based on, so a partial picture is never sold as a full one.

import { InputError } from "../odata.js";
import type { Row, SapClient } from "../sap.js";
import type { Catalog, CatalogField, Dataset, FilterInput } from "../catalog/types.js";
import { compileQuery, findField, getDataset } from "../query/compile.js";
import { shapeRows } from "../query/engine.js";

export const AGGS = ["sum", "count", "avg", "min", "max"] as const;
export type Agg = (typeof AGGS)[number];
export const BUCKETS = ["day", "week", "month", "quarter", "year"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const CHARTS = ["auto", "bar", "column", "line", "pie", "donut"] as const;
export type ChartKind = (typeof CHARTS)[number];

/** Rows read per SAP call, and the most rows one analysis may read. */
export const PAGE_SIZE = 500;
export const DEFAULT_MAX_ROWS = 1000;
export const MAX_ROWS_CAP = 5000;
export const MAX_GROUPS = 20;

export interface AnalyzeRequest {
  dataset: string;
  filters?: FilterInput[];
  group_by: string;
  time_bucket?: Bucket;
  measure?: string;
  agg?: Agg;
  /** Multiply the measure by this field per row first (price x quantity = value). */
  times?: string;
  top?: number;
  chart?: ChartKind;
  title?: string;
  max_rows?: number;
}

export interface Point {
  label: string;
  value: number;
  /** True for a period that has not ended yet (this day, week, month...). */
  partial?: boolean;
  /** The raw group key (ID, code or period), for links and drill-down. */
  key: string;
}

export interface Analysis {
  title: string;
  dataset: string;
  source: string;
  filter: string;
  group_by: { field: string; label: string; bucket?: Bucket };
  measure: { label: string; agg: Agg; unit?: string };
  chart: Exclude<ChartKind, "auto">;
  points: Point[];
  insights: string[];
  coverage: { rows_used: number; total_matches?: number; complete: boolean; text: string };
  notes: string[];
}

const DAY = 86_400_000;

function bucketKey(date: string, b: Bucket): string {
  const d = new Date(`${date}T00:00:00Z`);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (b) {
    case "day":
      return date;
    case "week": {
      const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
      return new Date(d.getTime() - dow * DAY).toISOString().slice(0, 10);
    }
    case "month":
      return `${y}-${String(m + 1).padStart(2, "0")}`;
    case "quarter":
      return `${y}-Q${Math.floor(m / 3) + 1}`;
    case "year":
      return String(y);
  }
}

function nextKey(key: string, b: Bucket): string {
  switch (b) {
    case "day":
    case "week": {
      const d = new Date(`${key}T00:00:00Z`);
      return new Date(d.getTime() + (b === "day" ? DAY : 7 * DAY)).toISOString().slice(0, 10);
    }
    case "month": {
      const [y, m] = key.split("-").map(Number);
      return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    }
    case "quarter": {
      const [y, q] = key.split("-Q").map(Number);
      return q === 4 ? `${y + 1}-Q1` : `${y}-Q${q + 1}`;
    }
    case "year":
      return String(Number(key) + 1);
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function bucketLabel(key: string, b: Bucket): string {
  if (b === "day") return `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;
  if (b === "week") return `Wk ${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;
  if (b === "month") return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  return key.replace("-", " ");
}

/** Short number for people: 1,234 / 12.3k / 4.5M. */
export function fmt(n: number, unit?: string): string {
  const a = Math.abs(n);
  const s =
    a >= 1e9 ? `${(n / 1e9).toFixed(1)}bn` : a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return unit ? `${s} ${unit}` : s;
}

const pct = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

function groupLabel(field: CatalogField, raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "(empty)";
  if (field.kind === "boolean") return raw === true || raw === "true" ? "Yes" : "No";
  const s = String(raw);
  return field.values?.[s] ?? s;
}

async function readRows(sap: SapClient, ds: Dataset, q: ReturnType<typeof compileQuery>, maxRows: number) {
  const rows: Row[] = [];
  let total: number | undefined;
  while (rows.length < maxRows) {
    const top = Math.min(PAGE_SIZE, maxRows - rows.length);
    const res = await sap.query(ds.service, ds.entitySet, { filter: q.filter, select: q.select, orderby: q.orderby, top, skip: rows.length, count: rows.length === 0 });
    if (rows.length === 0) total = res.total;
    rows.push(...res.rows);
    if (res.rows.length < top) break;
    if (total !== undefined && rows.length >= total) break;
  }
  return { rows: shapeRows(ds, rows), total };
}

/** Turn IDs into "Name (ID)" when the catalog says where names live. Best effort, never fails the answer. */
async function resolveNames(sap: SapClient, catalog: Catalog, field: CatalogField, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!field.refersTo || ids.length === 0) return names;
  try {
    const target = getDataset(catalog.datasets, field.refersTo.dataset);
    const idField = target.lookup?.idField;
    if (!idField) return names;
    const q = compileQuery(catalog.datasets, {
      dataset: target.id,
      filters: [{ field: idField, op: "in", values: ids.slice(0, 25) }],
      select: [idField, field.refersTo.nameField],
      top: 25,
    });
    const res = await sap.query(target.service, target.entitySet, { filter: q.filter, select: q.select, top: q.top });
    for (const r of res.rows) {
      const name = r[field.refersTo.nameField];
      if (name) names.set(String(r[idField]), String(name));
    }
  } catch {
    // Names are a nicety. Show IDs if the lookup fails.
  }
  return names;
}

export async function analyze(sap: SapClient, catalog: Catalog, req: AnalyzeRequest): Promise<Analysis> {
  const ds = getDataset(catalog.datasets, req.dataset);
  if (!req.group_by) throw new InputError("Say what to group by (group_by), e.g. a supplier, a status or a date field.");
  const group = findField(ds, req.group_by);
  const isTime = group.kind === "date" || group.kind === "datetime";
  const bucket: Bucket | undefined = isTime ? (req.time_bucket ?? "month") : undefined;
  if (req.time_bucket && !isTime) throw new InputError(`time_bucket only works when grouping by a date. ${group.name} is ${group.kind}.`);
  if (bucket && !BUCKETS.includes(bucket)) throw new InputError(`time_bucket must be one of: ${BUCKETS.join(", ")}.`);

  const measure = req.measure ? findField(ds, req.measure) : undefined;
  if (measure && measure.kind !== "number") throw new InputError(`${measure.name} is not a number. Use a number field as measure, or leave it out to count rows.`);
  const agg: Agg = req.agg ?? (measure ? "sum" : "count");
  if (!AGGS.includes(agg)) throw new InputError(`agg must be one of: ${AGGS.join(", ")}.`);
  if (agg !== "count" && !measure) throw new InputError(`"${agg}" needs a measure field. Use agg "count" to count rows.`);
  const times = req.times ? findField(ds, req.times) : undefined;
  if (times && times.kind !== "number") throw new InputError(`times must be a number field; ${times.name} is ${times.kind}.`);
  const unitField = agg !== "count" && measure?.unit ? findField(ds, measure.unit) : undefined;

  const chart = (req.chart ?? "auto") as ChartKind;
  if (!CHARTS.includes(chart)) throw new InputError(`chart must be one of: ${CHARTS.join(", ")}.`);
  const top = Math.min(Math.max(1, Math.floor(Number(req.top ?? 10)) || 10), MAX_GROUPS);
  const maxRows = Math.min(Math.max(1, Math.floor(Number(req.max_rows ?? DEFAULT_MAX_ROWS)) || DEFAULT_MAX_ROWS), MAX_ROWS_CAP);

  const select = [group.name, measure?.name, times?.name, unitField?.name].filter((x): x is string => Boolean(x));
  // Newest first for time series, so a capped read shows the latest periods.
  const order_by = isTime && group.sortable ? `${group.name} desc` : undefined;
  const q = compileQuery(catalog.datasets, { dataset: ds.id, filters: req.filters, select: [...new Set(select)], order_by, top: 1 });

  const { rows: allRows, total } = await readRows(sap, ds, q, maxRows);
  const notes: string[] = [];

  // Never add amounts in different currencies or quantities in different units.
  let rows = allRows;
  let unit: string | undefined;
  if (unitField) {
    const byUnit = new Map<string, number>();
    for (const r of rows) byUnit.set(String(r[unitField.name] ?? ""), (byUnit.get(String(r[unitField.name] ?? "")) ?? 0) + 1);
    const ranked = [...byUnit.entries()].sort((a, b) => b[1] - a[1]);
    unit = ranked[0]?.[0] || undefined;
    if (ranked.length > 1) {
      rows = rows.filter((r) => String(r[unitField.name] ?? "") === ranked[0][0]);
      notes.push(
        `Only ${unit} is shown. Left out ${ranked.slice(1).map(([u, n]) => `${n} row${n === 1 ? "" : "s"} in ${u || "no unit"}`).join(", ")}, because amounts in different ${unitField.label.toLowerCase().includes("unit") ? "units" : "currencies"} cannot be added up.`,
      );
    }
  }

  // Aggregate.
  const acc = new Map<string, { sum: number; n: number; min: number; max: number; raw: unknown }>();
  let skipped = 0;
  for (const r of rows) {
    let key: string;
    const raw = r[group.name];
    if (isTime) {
      if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(raw)) {
        skipped++;
        continue;
      }
      key = bucketKey(raw.slice(0, 10), bucket!);
    } else key = raw === null || raw === undefined ? "" : String(raw);
    let v = 1;
    if (measure) {
      const m = Number(r[measure.name]);
      const t = times ? Number(r[times.name]) : 1;
      if (!Number.isFinite(m) || !Number.isFinite(t)) {
        skipped++;
        continue;
      }
      v = m * t;
    }
    const a = acc.get(key) ?? { sum: 0, n: 0, min: Infinity, max: -Infinity, raw };
    a.sum += v;
    a.n += 1;
    a.min = Math.min(a.min, v);
    a.max = Math.max(a.max, v);
    acc.set(key, a);
  }
  if (skipped) notes.push(`${skipped} row${skipped === 1 ? "" : "s"} had no usable value and were skipped.`);

  const valueOf = (a: { sum: number; n: number; min: number; max: number }) =>
    agg === "count" ? a.n : agg === "sum" ? a.sum : agg === "avg" ? a.sum / a.n : agg === "min" ? a.min : a.max;

  let points: Point[];
  if (isTime) {
    const keys = [...acc.keys()].sort();
    // Fill empty periods with 0 so a gap shows as a gap, not as a straight line.
    const filled: string[] = [];
    if (keys.length && (agg === "count" || agg === "sum")) {
      for (let k = keys[0]; k <= keys[keys.length - 1] && filled.length < 400; k = nextKey(k, bucket!)) filled.push(k);
    } else filled.push(...keys);
    const running = bucketKey(new Date(now()).toISOString().slice(0, 10), bucket!);
    points = filled.map((k) => ({
      key: k,
      label: bucketLabel(k, bucket!) + (k === running ? " (so far)" : ""),
      value: round(acc.has(k) ? valueOf(acc.get(k)!) : 0),
      ...(k === running ? { partial: true } : {}),
    }));
    if (points.some((p) => p.partial)) notes.push(`The last ${bucket} is still running, so it is left out of the comparisons.`);
    if (points.length > 60) {
      notes.push(`Showing the latest 60 of ${points.length} periods.`);
      points = points.slice(-60);
    }
  } else {
    const ranked = [...acc.entries()].map(([k, a]) => ({ key: k, a, value: valueOf(a) })).sort((x, y) => y.value - x.value);
    const shown = ranked.slice(0, top);
    const rest = ranked.slice(top);
    const names = await resolveNames(sap, catalog, group, shown.map((s) => s.key).filter(Boolean));
    points = shown.map((s) => {
      const base = groupLabel(group, s.a.raw);
      const name = names.get(s.key);
      return { key: s.key, label: name ? `${name} (${s.key})` : base, value: round(s.value) };
    });
    if (rest.length) {
      if (agg === "sum" || agg === "count") {
        points.push({ key: "__other", label: `Other (${rest.length})`, value: round(rest.reduce((t, r) => t + r.value, 0)) });
      } else notes.push(`${rest.length} more group${rest.length === 1 ? "" : "s"} not shown.`);
    }
  }

  const chosen: Exclude<ChartKind, "auto"> =
    chart !== "auto" ? chart : isTime ? (points.length <= 3 ? "column" : "line") : "bar";

  const rowsUsed = allRows.length;
  const complete = total === undefined ? rowsUsed < maxRows : rowsUsed >= total;
  const coverage = {
    rows_used: rowsUsed,
    ...(total !== undefined ? { total_matches: total } : {}),
    complete,
    text: complete
      ? `Based on all ${rowsUsed.toLocaleString("en-US")} matching rows.`
      : `Based on the ${isTime ? "latest " : "first "}${rowsUsed.toLocaleString("en-US")} of ${total !== undefined ? total.toLocaleString("en-US") : "more"} matching rows. Narrow the filter (for example a shorter date range) for the full picture.`,
  };

  const measureLabel =
    agg === "count" ? `Number of ${ds.title.toLowerCase()}` : `${agg === "sum" ? "Total" : agg === "avg" ? "Average" : agg === "min" ? "Lowest" : "Highest"} ${times ? `${measure!.label.toLowerCase()} × ${times.label.toLowerCase()}` : measure!.label.toLowerCase()}`;
  const title =
    (req.title ?? "").trim().slice(0, 120) ||
    `${measureLabel} by ${isTime ? `${bucket}` : group.label.toLowerCase()}`;

  return {
    title,
    dataset: ds.id,
    source: `SAP ${ds.service} / ${ds.entitySet}`,
    filter: q.explained,
    group_by: { field: group.name, label: group.label, ...(bucket ? { bucket } : {}) },
    measure: { label: measureLabel, agg, ...(unit ? { unit } : {}) },
    chart: chosen,
    points,
    insights: insights(points, { isTime, agg, unit, groupLabel: group.label, bucket }),
    coverage,
    notes,
  };
}

/** Injectable clock for tests. */
let now = () => Date.now();
export function setClock(fn: () => number) {
  now = fn;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Plain facts worked out in code. The model may rephrase them but must not invent others. */
export function insights(points: Point[], o: { isTime: boolean; agg: Agg; unit?: string; groupLabel: string; bucket?: Bucket }): string[] {
  const out: string[] = [];
  const real = points.filter((p) => p.key !== "__other");
  if (real.length === 0) return ["No data matches this question."];
  const total = points.reduce((t, p) => t + p.value, 0);
  const additive = o.agg === "sum" || o.agg === "count";

  if (o.isTime) {
    const done = real.filter((p) => !p.partial);
    if (done.length === 0) return [`Total so far: ${fmt(total, o.unit)}. No finished ${o.bucket} to compare with yet.`];
    const first = done[0];
    const last = done[done.length - 1];
    if (additive) out.push(`Total: ${fmt(total, o.unit)} over ${real.length} ${o.bucket}${real.length === 1 ? "" : "s"}${real.length > done.length ? " (the last one still running)" : ""}.`);
    if (done.length > 1) {
      const peak = done.reduce((a, b) => (b.value > a.value ? b : a));
      const low = done.reduce((a, b) => (b.value < a.value ? b : a));
      out.push(`Highest: ${peak.label} (${fmt(peak.value, o.unit)}). Lowest: ${low.label} (${fmt(low.value, o.unit)}).`);
      if (first.value !== 0) {
        const change = Math.round(((last.value - first.value) / Math.abs(first.value)) * 100);
        out.push(`${last.label} vs ${first.label}: ${change >= 0 ? "+" : ""}${change}% (${fmt(first.value, o.unit)} → ${fmt(last.value, o.unit)}).`);
      }
      const prev = done[done.length - 2];
      if (prev.value !== 0 && done.length > 2) {
        const c = Math.round(((last.value - prev.value) / Math.abs(prev.value)) * 100);
        out.push(`Last ${o.bucket} vs the one before: ${c >= 0 ? "+" : ""}${c}%.`);
      }
    }
    return out;
  }

  const topP = real[0];
  if (additive && total > 0) {
    out.push(`Total: ${fmt(total, o.unit)}${points.length > real.length ? ` (top ${real.length} shown, the rest in "Other")` : ""}.`);
    out.push(`Largest: ${topP.label} with ${fmt(topP.value, o.unit)} (${pct(topP.value, total)}% of the total).`);
    if (real.length >= 3) {
      const top3 = real.slice(0, 3).reduce((t, p) => t + p.value, 0);
      out.push(`The top 3 make up ${pct(top3, total)}%.`);
    }
  } else {
    out.push(`Highest: ${topP.label} (${fmt(topP.value, o.unit)}). Lowest shown: ${real[real.length - 1].label} (${fmt(real[real.length - 1].value, o.unit)}).`);
  }
  return out;
}
