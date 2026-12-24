// The compiler: turns a structured request from the agent into a safe OData V2 query.
//
// The agent never writes $filter text. It names a dataset, fields and operators from the
// catalog; this file checks every part against the catalog and formats every value by its
// SAP type. Anything unknown is refused with a message that says how to fix the call.

import { InputError } from "../odata.js";
import type { CatalogField, Dataset, FilterInput } from "../catalog/types.js";
import { resolveDate } from "./dates.js";

export const OPS = ["eq", "ne", "gt", "ge", "lt", "le", "between", "in", "contains", "startswith", "empty", "notempty"] as const;
export type Op = (typeof OPS)[number];

const OPS_BY_KIND: Record<CatalogField["kind"], Op[]> = {
  text: ["eq", "ne", "in", "contains", "startswith", "empty", "notempty", "gt", "ge", "lt", "le"],
  date: ["eq", "ne", "gt", "ge", "lt", "le", "between"],
  datetime: ["gt", "ge", "lt", "le", "between"],
  number: ["eq", "ne", "gt", "ge", "lt", "le", "between", "in"],
  boolean: ["eq", "ne"],
};

export const MAX_IN_VALUES = 25;
export const MAX_FILTERS = 8;

export interface QueryRequest {
  dataset: string;
  filters?: FilterInput[];
  select?: string[];
  order_by?: string;
  top?: number;
  include_total?: boolean;
}

export interface CompiledQuery {
  dataset: Dataset;
  filter?: string;
  select: string[];
  orderby?: string;
  top: number;
  count: boolean;
  /** The same filter in plain words, shown to the user as the source of the answer. */
  explained: string;
}

export function opsFor(kind: CatalogField["kind"]): Op[] {
  return OPS_BY_KIND[kind];
}

/** Small edit distance, for "did you mean" hints. */
function distance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]/g, "");

/** Find a field by SAP name, label or synonym (case and spaces ignored). */
export function findField(ds: Dataset, name: string): CatalogField {
  const n = norm(name);
  const hit =
    ds.fields.find((f) => norm(f.name) === n) ??
    ds.fields.find((f) => norm(f.label) === n) ??
    ds.fields.find((f) => (f.synonyms ?? []).some((s) => norm(s) === n));
  if (hit) return hit;
  const best = [...ds.fields].sort((a, b) => distance(n, norm(a.name)) - distance(n, norm(b.name)))[0];
  throw new InputError(
    `Field "${name}" is not in dataset ${ds.id}. ${best ? `Did you mean ${best.name}? ` : ""}Allowed fields: ${ds.fields.map((f) => f.name).join(", ")}.`,
  );
}

function literal(field: CatalogField, raw: string): string {
  const v = String(raw ?? "").trim();
  switch (field.kind) {
    case "date":
      return `datetime'${resolveDate(v)}T00:00:00'`;
    case "datetime":
      return `datetimeoffset'${resolveDate(v)}T00:00:00Z'`;
    case "number": {
      if (!/^-?\d+(\.\d+)?$/.test(v)) throw new InputError(`${field.name} needs a number, got "${raw}".`);
      if (field.edmType === "Edm.Decimal") return `${v}M`;
      if (field.edmType === "Edm.Double") return `${v}d`;
      if (field.edmType === "Edm.Int64") return `${v}L`;
      return v;
    }
    case "boolean": {
      const b = v.toLowerCase();
      if (["true", "yes", "x", "1"].includes(b)) return "true";
      if (["false", "no", "", "0"].includes(b)) return "false";
      throw new InputError(`${field.name} needs true or false, got "${raw}".`);
    }
    default: {
      if (/[\u0000-\u001f\u007f]/.test(v)) throw new InputError(`Value for ${field.name} has invalid characters.`);
      const max = Math.max(field.maxLength ?? 0, 60);
      if (v.length > max) throw new InputError(`Value for ${field.name} is too long (max ${max} characters).`);
      // A code field may be given as its meaning ("Fully delivered" -> "C").
      const code = field.values ? Object.entries(field.values).find(([, meaning]) => norm(meaning) === norm(v))?.[0] : undefined;
      // OData escapes a quote by doubling it. This is the only escaping a string literal needs.
      return `'${(code ?? v).replace(/'/g, "''")}'`;
    }
  }
}

function plain(field: CatalogField, raw: string): string {
  if (field.kind === "date" || field.kind === "datetime") return resolveDate(raw);
  // Show the value SAP gets ("x" and "yes" both mean true), so the source line matches the query.
  if (field.kind === "boolean") return literal(field, raw) === "true" ? "yes" : "no";
  return raw;
}

function compileFilter(ds: Dataset, f: FilterInput): { odata: string; words: string; field: CatalogField } {
  if (!f || typeof f.field !== "string") throw new InputError("Each filter needs a field.");
  const field = findField(ds, f.field);
  if (!field.filterable) throw new InputError(`SAP does not allow filtering on ${field.name}.`);
  const op = String(f.op ?? "eq").toLowerCase() as Op;
  const allowed = opsFor(field.kind);
  if (!allowed.includes(op)) throw new InputError(`Operator "${f.op}" does not work on ${field.name} (${field.kind}). Use one of: ${allowed.join(", ")}.`);
  const F = field.name;
  const need = (x: string | undefined, what = "value") => {
    if (x === undefined || x === null || String(x).trim() === "") throw new InputError(`Filter on ${F} with "${op}" needs a ${what}.`);
    return String(x);
  };
  switch (op) {
    case "between": {
      const from = need(f.value, "value (start)");
      const to = need(f.to, "'to' (end)");
      return { field, odata: `(${F} ge ${literal(field, from)} and ${F} le ${literal(field, to)})`, words: `${field.label} from ${plain(field, from)} to ${plain(field, to)}` };
    }
    case "in": {
      const values = (f.values ?? (f.value ? String(f.value).split(",") : [])).map((x) => String(x).trim()).filter(Boolean);
      if (values.length === 0) throw new InputError(`Filter on ${F} with "in" needs values.`);
      if (values.length > MAX_IN_VALUES) throw new InputError(`Too many values for ${F} (max ${MAX_IN_VALUES}). Narrow the question.`);
      return { field, odata: `(${values.map((x) => `${F} eq ${literal(field, x)}`).join(" or ")})`, words: `${field.label} is one of ${values.join(", ")}` };
    }
    case "contains": {
      const v = need(f.value);
      return { field, odata: `substringof(${literal(field, v)},${F}) eq true`, words: `${field.label} contains "${v}"` };
    }
    case "startswith": {
      const v = need(f.value);
      return { field, odata: `startswith(${F},${literal(field, v)}) eq true`, words: `${field.label} starts with "${v}"` };
    }
    case "empty":
      return { field, odata: `${F} eq ''`, words: `${field.label} is empty` };
    case "notempty":
      return { field, odata: `${F} ne ''`, words: `${field.label} is set` };
    default: {
      const v = need(f.value);
      const sym = { eq: "=", ne: "≠", gt: ">", ge: "≥", lt: "<", le: "≤" }[op];
      const meaning = field.values?.[v] ? ` (${field.values[v]})` : "";
      return { field, odata: `${F} ${op} ${literal(field, v)}`, words: `${field.label} ${sym} ${plain(field, v)}${meaning}` };
    }
  }
}

export function getDataset(datasets: Dataset[], id: string): Dataset {
  const n = norm(id ?? "");
  const ds = datasets.find((d) => norm(d.id) === n) ?? datasets.find((d) => d.synonyms.some((s) => norm(s) === n) || norm(d.title) === n);
  if (!ds) throw new InputError(`Unknown dataset "${id}". Call sap_list_datasets. Known: ${datasets.map((d) => d.id).join(", ")}.`);
  return ds;
}

export function compileQuery(datasets: Dataset[], req: QueryRequest): CompiledQuery {
  const ds = getDataset(datasets, req.dataset);
  const filters = req.filters ?? [];
  if (!Array.isArray(filters)) throw new InputError("filters must be a list.");
  if (filters.length > MAX_FILTERS) throw new InputError(`Too many filters (max ${MAX_FILTERS}).`);
  const parts = filters.map((f) => compileFilter(ds, f));

  if (ds.requiredFilters?.length && !parts.some((p) => ds.requiredFilters!.includes(p.field.name))) {
    throw new InputError(`Dataset ${ds.id} is large. Filter on at least one of: ${ds.requiredFilters.join(", ")}.`);
  }

  const select = (req.select?.length ? req.select : ds.defaultSelect).map((s) => findField(ds, s).name);
  // Always return the fields we filtered on, so the answer can show them.
  for (const p of parts) if (!select.includes(p.field.name)) select.push(p.field.name);

  let orderby = ds.defaultOrderBy;
  if (req.order_by) {
    const words = req.order_by.trim().split(/\s+/);
    const last = words.length > 1 ? words[words.length - 1].toLowerCase() : "";
    const hasDir = last === "asc" || last === "desc";
    const field = findField(ds, (hasDir ? words.slice(0, -1) : words).join(" "));
    if (!field.sortable) throw new InputError(`SAP does not allow sorting on ${field.name}.`);
    const dir = hasDir ? last : "asc";
    orderby = `${field.name} ${dir}`;
  }

  const wanted = req.top === undefined || req.top === null ? 20 : Math.floor(Number(req.top));
  if (!Number.isFinite(wanted) || wanted < 0) throw new InputError("top must be 0 or more.");
  const top = Math.min(wanted, ds.maxRows);

  return {
    dataset: ds,
    filter: parts.length ? parts.map((p) => p.odata).join(" and ") : undefined,
    select,
    orderby,
    top,
    count: Boolean(req.include_total) || top === 0,
    explained: parts.length ? parts.map((p) => p.words).join(" AND ") : "no filter",
  };
}
