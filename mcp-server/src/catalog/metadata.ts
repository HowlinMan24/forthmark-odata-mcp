// Reads an SAP OData V2 $metadata document and returns the entity sets and their fields,
// with the SAP annotations that matter for querying (label, filterable, sortable, display format).
// No XML library: SAP metadata is regular enough for attribute parsing, and this only runs
// at catalog-build time on documents we fetched ourselves.

export interface MetaField {
  name: string;
  type: string; // Edm.String, Edm.DateTime, Edm.Decimal, ...
  label?: string; // sap:label
  quickinfo?: string; // sap:quickinfo (longer description)
  maxLength?: number;
  precision?: number;
  scale?: number;
  filterable: boolean; // sap:filterable (default true)
  sortable: boolean; // sap:sortable (default true)
  displayFormat?: string; // sap:display-format: Date, NonNegative, UpperCase
  unit?: string; // sap:unit -> name of the unit/currency field
  text?: string; // sap:text -> name of the field holding the readable text
  key: boolean;
}

export interface MetaEntitySet {
  name: string;
  entityType: string;
  label?: string;
  requiresFilter: boolean; // sap:requires-filter
  countable: boolean;
  fields: MetaField[];
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)="([^"]*)"/g)) out[m[1]] = decodeXml(m[2]);
  return out;
}

function decodeXml(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

const num = (v: string | undefined) => (v === undefined || v === "" || v === "Max" ? undefined : Number(v));

export function parseMetadata(xml: string): MetaEntitySet[] {
  const types = new Map<string, { fields: MetaField[] }>();
  for (const m of xml.matchAll(/<EntityType\b([^>]*)>([\s\S]*?)<\/EntityType>/g)) {
    const t = attrs(m[1]);
    const body = m[2];
    const keys = new Set([...body.matchAll(/<PropertyRef\b([^>]*)\/>/g)].map((k) => attrs(k[1]).Name));
    const fields: MetaField[] = [];
    for (const p of body.matchAll(/<Property\b([^>]*?)\/?>/g)) {
      const a = attrs(p[1]);
      if (!a.Name || !a.Type) continue;
      fields.push({
        name: a.Name,
        type: a.Type,
        label: a["sap:label"],
        quickinfo: a["sap:quickinfo"],
        maxLength: num(a.MaxLength),
        precision: num(a.Precision),
        scale: num(a.Scale),
        filterable: a["sap:filterable"] !== "false",
        sortable: a["sap:sortable"] !== "false",
        displayFormat: a["sap:display-format"],
        unit: a["sap:unit"],
        text: a["sap:text"],
        key: keys.has(a.Name),
      });
    }
    types.set(t.Name, { fields });
  }
  const sets: MetaEntitySet[] = [];
  for (const m of xml.matchAll(/<EntitySet\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]);
    const typeName = (a.EntityType ?? "").split(".").pop() ?? "";
    const t = types.get(typeName);
    if (!a.Name || !t) continue;
    sets.push({
      name: a.Name,
      entityType: typeName,
      label: a["sap:label"],
      requiresFilter: a["sap:requires-filter"] === "true",
      countable: a["sap:countable"] !== "false",
      fields: t.fields,
    });
  }
  return sets;
}
