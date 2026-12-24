// The catalog: the only SAP data the agent may touch, described in business words.
// It is built from SAP's own $metadata (types, labels, filterable) plus a hand-curated file
// (which fields are allowed, synonyms, code meanings, examples). Fields not listed are never
// selected, filtered or returned. That is the allow-list.

export type FieldKind = "text" | "date" | "datetime" | "number" | "boolean";

export interface CatalogField {
  name: string; // SAP property name
  label: string;
  kind: FieldKind;
  edmType: string; // Edm.String, Edm.DateTime, ...
  maxLength?: number;
  description?: string;
  synonyms?: string[];
  values?: Record<string, string>; // code -> meaning
  /** For amounts and quantities: the field that holds their currency or unit. Never add across units. */
  unit?: string;
  /** For IDs that point to another dataset (e.g. Supplier): where to find a readable name. */
  refersTo?: { dataset: string; nameField: string };
  filterable: boolean;
  sortable: boolean;
}

export interface ExampleQuery {
  question: string;
  query: {
    filters?: FilterInput[];
    select?: string[];
    order_by?: string;
    top?: number;
    include_total?: boolean;
  };
}

export interface FilterInput {
  field: string;
  op: string;
  value?: string;
  values?: string[];
  to?: string;
}

export interface Dataset {
  id: string;
  title: string;
  description: string;
  synonyms: string[];
  service: string;
  entitySet: string;
  defaultSelect: string[];
  defaultOrderBy?: string;
  maxRows: number;
  /** At least one of these fields must be filtered (protects SAP from scanning big tables). */
  requiredFilters?: string[];
  lookup?: { searchFields: string[]; idField: string };
  fields: CatalogField[];
  examples: ExampleQuery[];
}

export interface Catalog {
  system: string;
  odataVersion: "2";
  builtAt: string;
  datasets: Dataset[];
}

export function kindOf(edmType: string): FieldKind {
  switch (edmType) {
    case "Edm.DateTime":
      return "date";
    case "Edm.DateTimeOffset":
      return "datetime";
    case "Edm.Decimal":
    case "Edm.Double":
    case "Edm.Single":
    case "Edm.Int16":
    case "Edm.Int32":
    case "Edm.Int64":
    case "Edm.Byte":
      return "number";
    case "Edm.Boolean":
      return "boolean";
    default:
      return "text";
  }
}
