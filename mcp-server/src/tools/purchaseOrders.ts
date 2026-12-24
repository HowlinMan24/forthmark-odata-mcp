import { z } from "zod";
import { clampLimit, parseODataDate, safeId } from "../odata.js";
import type { SapClient } from "../sap.js";

export const SERVICE = "API_PURCHASEORDER_PROCESS_SRV";

export const getPurchaseOrdersInput = {
  supplierId: z.string().optional().describe("SAP supplier ID. Use search_suppliers first if you only have a name."),
  limit: z.number().int().optional().describe("Max results (default 10, max 50). Newest first."),
};

export interface PurchaseOrder {
  purchaseOrder: string;
  supplierId: string;
  date: string | null;
  companyCode: string;
  currency: string;
  type: string;
}

export async function getPurchaseOrders(
  sap: SapClient,
  args: { supplierId?: string; limit?: number },
): Promise<PurchaseOrder[]> {
  const rows = await sap.list(SERVICE, "A_PurchaseOrder", {
    filter: args.supplierId ? `Supplier eq '${safeId(args.supplierId, "Supplier ID")}'` : undefined,
    select: ["PurchaseOrder", "Supplier", "PurchaseOrderDate", "CompanyCode", "DocumentCurrency", "PurchaseOrderType"],
    top: clampLimit(args.limit),
    orderby: "PurchaseOrderDate desc",
  });
  return rows.map((r) => ({
    purchaseOrder: String(r.PurchaseOrder),
    supplierId: String(r.Supplier ?? ""),
    date: parseODataDate(r.PurchaseOrderDate),
    companyCode: String(r.CompanyCode ?? ""),
    currency: String(r.DocumentCurrency ?? ""),
    type: String(r.PurchaseOrderType ?? ""),
  }));
}
