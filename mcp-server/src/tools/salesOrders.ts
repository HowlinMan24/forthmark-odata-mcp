import { z } from "zod";
import { clampLimit, InputError, parseODataDate, safeId } from "../odata.js";
import type { SapClient } from "../sap.js";

export const SERVICE = "API_SALES_ORDER_SRV";

export const getSalesOrdersInput = {
  salesOrder: z.string().optional().describe("Exact SAP sales order number, e.g. '1'."),
  customerId: z.string().optional().describe("SAP customer ID (SoldToParty) to list that customer's orders."),
  limit: z.number().int().optional().describe("Max results (default 10, max 50). Newest first."),
};

const PROCESS_STATUS: Record<string, string> = {
  "": "Not relevant",
  A: "Open (not yet processed)",
  B: "In progress (partially processed)",
  C: "Completed",
};

export function statusText(code: unknown): string {
  const c = typeof code === "string" ? code : "";
  return PROCESS_STATUS[c] ?? `Unknown (${c})`;
}

export interface SalesOrder {
  salesOrder: string;
  customerId: string;
  date: string | null;
  netAmount: number | null;
  currency: string;
  status: string;
  deliveryStatus: string;
}

export async function getSalesOrders(
  sap: SapClient,
  args: { salesOrder?: string; customerId?: string; limit?: number },
): Promise<SalesOrder[]> {
  if (args.salesOrder && args.customerId) throw new InputError("Give a sales order number or a customer ID, not both.");
  let filter: string | undefined;
  if (args.salesOrder) filter = `SalesOrder eq '${safeId(args.salesOrder, "Sales order")}'`;
  else if (args.customerId) filter = `SoldToParty eq '${safeId(args.customerId, "Customer ID")}'`;

  const rows = await sap.list(SERVICE, "A_SalesOrder", {
    filter,
    select: [
      "SalesOrder", "SoldToParty", "SalesOrderDate", "TotalNetAmount",
      "TransactionCurrency", "OverallSDProcessStatus", "OverallTotalDeliveryStatus",
    ],
    top: args.salesOrder ? 1 : clampLimit(args.limit),
    orderby: "SalesOrderDate desc",
  });
  return rows.map((r) => {
    const amount = Number(r.TotalNetAmount);
    return {
      salesOrder: String(r.SalesOrder),
      customerId: String(r.SoldToParty ?? ""),
      date: parseODataDate(r.SalesOrderDate),
      netAmount: Number.isFinite(amount) ? amount : null,
      currency: String(r.TransactionCurrency ?? ""),
      status: statusText(r.OverallSDProcessStatus),
      deliveryStatus: statusText(r.OverallTotalDeliveryStatus),
    };
  });
}
