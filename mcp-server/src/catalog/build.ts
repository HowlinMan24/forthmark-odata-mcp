// Merge SAP $metadata (facts) with the curation file (choices) into one catalog.
// Building fails loudly if the curation names a field or entity set SAP does not have,
// so a typo never reaches the agent.

import type { MetaEntitySet } from "./metadata.js";
import { kindOf, type Catalog, type CatalogField, type Dataset, type ExampleQuery } from "./types.js";

export interface CurationField {
  name: string;
  label?: string;
  description?: string;
  synonyms?: string[];
  values?: Record<string, string>;
  unit?: string;
  refersTo?: { dataset: string; nameField: string };
}

export interface CurationDataset {
  id: string;
  title: string;
  description: string;
  synonyms?: string[];
  service: string;
  entitySet: string;
  defaultSelect: string[];
  defaultOrderBy?: string;
  maxRows?: number;
  requiredFilters?: string[];
  lookup?: { searchFields: string[]; idField: string };
  fields: CurationField[];
  examples?: ExampleQuery[];
}

export interface Curation {
  system: string;
  datasets: CurationDataset[];
}

/** Turn an SAP label like "Purch. Organization" into something readable when no label is curated. */
function niceLabel(field: CurationField, sapLabel?: string): string {
  if (field.label) return field.label;
  if (sapLabel && !/\.\s|\.$/.test(sapLabel) && sapLabel.length > 2) return sapLabel;
  return field.name.replace(/([a-z])([A-Z])/g, "$1 $2");
}

export function buildCatalog(curation: Curation, metadata: Map<string, MetaEntitySet[]>, builtAt = new Date().toISOString()): Catalog {
  const problems: string[] = [];
  const datasets: Dataset[] = [];
  const ids = new Set<string>();

  for (const c of curation.datasets) {
    if (ids.has(c.id)) problems.push(`Dataset id "${c.id}" is used twice.`);
    ids.add(c.id);
    const sets = metadata.get(c.service);
    if (!sets) {
      problems.push(`${c.id}: no metadata for service ${c.service}.`);
      continue;
    }
    const set = sets.find((s) => s.name === c.entitySet);
    if (!set) {
      problems.push(`${c.id}: entity set ${c.entitySet} not found in ${c.service}.`);
      continue;
    }
    const fields: CatalogField[] = [];
    for (const f of c.fields) {
      const m = set.fields.find((x) => x.name === f.name);
      if (!m) {
        problems.push(`${c.id}: field ${f.name} not found in ${c.entitySet}.`);
        continue;
      }
      fields.push({
        name: m.name,
        label: niceLabel(f, m.label),
        kind: kindOf(m.type),
        edmType: m.type,
        maxLength: m.maxLength,
        description: f.description ?? m.quickinfo,
        synonyms: f.synonyms,
        values: f.values,
        ...(f.unit ? { unit: f.unit } : {}),
        ...(f.refersTo ? { refersTo: f.refersTo } : {}),
        filterable: m.filterable,
        sortable: m.sortable,
      });
    }
    const names = new Set(fields.map((f) => f.name));
    const mustKnow = (list: string[] | undefined, what: string) => {
      for (const n of list ?? []) if (!names.has(n)) problems.push(`${c.id}: ${what} uses ${n}, which is not an allowed field.`);
    };
    mustKnow(c.defaultSelect, "defaultSelect");
    mustKnow(c.requiredFilters, "requiredFilters");
    mustKnow(c.lookup ? [...c.lookup.searchFields, c.lookup.idField] : [], "lookup");
    mustKnow(c.fields.flatMap((f) => (f.unit ? [f.unit] : [])), "unit");
    if (c.defaultOrderBy) mustKnow([c.defaultOrderBy.split(" ")[0]], "defaultOrderBy");
    // SAP itself demands a filter on some sets; make the catalog say so too.
    const required = c.requiredFilters ?? (set.requiresFilter ? fields.filter((f) => f.filterable).map((f) => f.name) : undefined);

    datasets.push({
      id: c.id,
      title: c.title,
      description: c.description,
      synonyms: c.synonyms ?? [],
      service: c.service,
      entitySet: c.entitySet,
      defaultSelect: c.defaultSelect,
      defaultOrderBy: c.defaultOrderBy,
      maxRows: Math.min(c.maxRows ?? 50, 200),
      requiredFilters: required,
      lookup: c.lookup,
      fields,
      examples: c.examples ?? [],
    });
  }

  if (problems.length) throw new Error(`Catalog has problems:\n- ${problems.join("\n- ")}`);
  return { system: curation.system, odataVersion: "2", builtAt, datasets };
}
