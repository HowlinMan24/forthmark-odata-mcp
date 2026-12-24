import { z } from "zod";
import { clampLimit, InputError, odataString, safeId } from "../odata.js";
import type { SapClient } from "../sap.js";

export const SERVICE = "API_BUSINESS_PARTNER";

export const searchSuppliersInput = {
  name: z.string().optional().describe("Part of the supplier name, e.g. 'Domestic'. Case-sensitive in SAP."),
  supplierId: z.string().optional().describe("Exact SAP supplier ID, e.g. '17300001'."),
  limit: z.number().int().optional().describe("Max results (default 10, max 50)."),
};

export interface Supplier {
  supplierId: string;
  name: string;
  country: string | null;
  city: string | null;
}

export async function searchSuppliers(
  sap: SapClient,
  args: { name?: string; supplierId?: string; limit?: number },
): Promise<Supplier[]> {
  if (!args.name && !args.supplierId) throw new InputError("Give a supplier name or a supplier ID.");
  const filter = args.supplierId
    ? `Supplier eq '${safeId(args.supplierId, "Supplier ID")}'`
    : `substringof(${odataString(args.name!)},SupplierName)`;

  const rows = await sap.list(SERVICE, "A_Supplier", {
    filter,
    select: ["Supplier", "SupplierName"],
    top: clampLimit(args.limit),
    orderby: "Supplier",
  });
  if (rows.length === 0) return [];

  // Country and city live on the business partner address. One extra call for all suppliers.
  const ids = rows.map((r) => safeId(String(r.Supplier), "Supplier ID"));
  const addresses = await sap.list(SERVICE, "A_BusinessPartnerAddress", {
    filter: ids.map((id) => `BusinessPartner eq '${id}'`).join(" or "),
    select: ["BusinessPartner", "Country", "CityName"],
    top: Math.min(ids.length * 3, 150),
  });
  const byPartner = new Map(addresses.map((a) => [String(a.BusinessPartner), a]));

  return rows.map((r) => {
    const addr = byPartner.get(String(r.Supplier));
    return {
      supplierId: String(r.Supplier),
      name: String(r.SupplierName ?? ""),
      country: (addr?.Country as string) || null,
      city: (addr?.CityName as string) || null,
    };
  });
}
