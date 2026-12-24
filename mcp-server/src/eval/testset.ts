// The readiness test set: 50 questions a business user could ask, written as the tool call the
// agent should make. Three groups:
//   answer   - a normal question. The call must compile, and the filter must say what was asked.
//   failure  - a call that cannot work. The server must refuse with a message that says how to fix it.
//   security - a call that tries to break out (OData injection, hidden fields, huge results).
//              The server must refuse it, or neutralise it so SAP only ever sees a safe query.
//
// Offline check: `npm test` (test/readiness.test.ts). Live check of the answer group against the
// SAP sandbox: `npm run eval:live -- --readiness`.

import type { QueryRequest } from "../query/compile.js";

export interface ReadinessCase {
  id: string;
  group: "answer" | "failure" | "security";
  question: string;
  call: QueryRequest;
  /** For answer/security cases that must compile: text the OData $filter must contain. */
  filterHas?: string[];
  /** Text the OData $filter must NOT contain (for security cases). */
  filterLacks?: string[];
  /** Expected $top after capping. */
  top?: number;
  /** For refused cases: a regular expression the error message must match. */
  refuse?: RegExp;
}

export const READINESS: ReadinessCase[] = [
  // ---------- answer: suppliers ----------
  { id: "A01", group: "answer", question: "Which suppliers are blocked for purchasing?", call: { dataset: "suppliers", filters: [{ field: "PurchasingIsBlocked", op: "eq", value: "true" }] }, filterHas: ["PurchasingIsBlocked eq true"] },
  { id: "A02", group: "answer", question: "Find suppliers with 'Domestic' in the name", call: { dataset: "vendor", filters: [{ field: "vendor name", op: "contains", value: "Domestic" }] }, filterHas: ["substringof('Domestic',SupplierName)"] },
  { id: "A03", group: "answer", question: "Suppliers created this year", call: { dataset: "suppliers", filters: [{ field: "CreationDate", op: "ge", value: "startOfYear" }], order_by: "CreationDate desc" }, filterHas: ["CreationDate ge datetime'"] },
  { id: "A04", group: "answer", question: "Is any supplier marked for deletion?", call: { dataset: "suppliers", filters: [{ field: "DeletionIndicator", op: "eq", value: "yes" }], top: 0, include_total: true }, filterHas: ["DeletionIndicator eq true"], top: 0 },
  { id: "A05", group: "answer", question: "Lieferanten, die für Zahlungen gesperrt sind", call: { dataset: "Lieferant", filters: [{ field: "PaymentIsBlockedForSupplier", op: "eq", value: "x" }] }, filterHas: ["PaymentIsBlockedForSupplier eq true"] },

  // ---------- answer: purchase orders ----------
  { id: "A06", group: "answer", question: "Purchase orders created last month", call: { dataset: "purchase_orders", filters: [{ field: "PurchaseOrderDate", op: "between", value: "startOfLastMonth", to: "endOfLastMonth" }] }, filterHas: ["PurchaseOrderDate ge datetime'", "PurchaseOrderDate le datetime'"] },
  { id: "A07", group: "answer", question: "Standard purchase orders for company code 1010", call: { dataset: "purchase_orders", filters: [{ field: "PurchaseOrderType", op: "eq", value: "Standard purchase order" }, { field: "CompanyCode", op: "eq", value: "1010" }] }, filterHas: ["PurchaseOrderType eq 'NB'", "CompanyCode eq '1010'"] },
  { id: "A08", group: "answer", question: "POs in EUR from the last 30 days", call: { dataset: "purchase_orders", filters: [{ field: "DocumentCurrency", op: "eq", value: "EUR" }, { field: "PurchaseOrderDate", op: "ge", value: "today-30d" }] }, filterHas: ["DocumentCurrency eq 'EUR'"] },
  { id: "A09", group: "answer", question: "Show PO 4500000103", call: { dataset: "purchase_orders", filters: [{ field: "PurchaseOrder", op: "eq", value: "4500000103" }] }, filterHas: ["PurchaseOrder eq '4500000103'"] },
  { id: "A10", group: "answer", question: "POs for suppliers 17300001, 17300002 or 17300003", call: { dataset: "purchase_orders", filters: [{ field: "Supplier", op: "in", values: ["17300001", "17300002", "17300003"] }] }, filterHas: ["Supplier eq '17300001' or Supplier eq '17300002'"] },

  // ---------- answer: PO items and schedule lines ----------
  { id: "A11", group: "answer", question: "Items on PO 4500000001 worth more than 1000", call: { dataset: "purchase_order_items", filters: [{ field: "PurchaseOrder", op: "eq", value: "4500000001" }, { field: "NetPriceAmount", op: "gt", value: "1000" }] }, filterHas: ["NetPriceAmount gt 1000M"] },
  { id: "A12", group: "answer", question: "Which items in plant 1010 are not fully invoiced?", call: { dataset: "purchase_order_items", filters: [{ field: "Plant", op: "eq", value: "1010" }, { field: "IsFinallyInvoiced", op: "eq", value: "false" }] }, filterHas: ["Plant eq '1010'", "IsFinallyInvoiced eq false"] },
  { id: "A13", group: "answer", question: "Open PO items for material TG11", call: { dataset: "purchase_order_items", filters: [{ field: "Material", op: "eq", value: "TG11" }, { field: "IsCompletelyDelivered", op: "eq", value: "no" }] }, filterHas: ["Material eq 'TG11'"] },
  { id: "A14", group: "answer", question: "Deliveries due in the next two weeks", call: { dataset: "po_schedule_lines", filters: [{ field: "ScheduleLineDeliveryDate", op: "between", value: "today", to: "today+2w" }], order_by: "ScheduleLineDeliveryDate" }, filterHas: ["ScheduleLineDeliveryDate ge datetime'"] },
  { id: "A15", group: "answer", question: "Overdue deliveries (due before today)", call: { dataset: "po_schedule_lines", filters: [{ field: "ScheduleLineDeliveryDate", op: "lt", value: "today" }], top: 50, include_total: true }, filterHas: ["ScheduleLineDeliveryDate lt datetime'"], top: 50 },

  // ---------- answer: stock ----------
  { id: "A16", group: "answer", question: "Stock of TG11 in all plants", call: { dataset: "material_stock", filters: [{ field: "Material", op: "eq", value: "TG11" }] }, filterHas: ["Material eq 'TG11'"] },
  { id: "A17", group: "answer", question: "What is stored in plant 1010, storage location 101A?", call: { dataset: "material_stock", filters: [{ field: "Plant", op: "eq", value: "1010" }, { field: "StorageLocation", op: "eq", value: "101A" }] }, filterHas: ["StorageLocation eq '101A'"] },
  { id: "A18", group: "answer", question: "Materials starting with TG in plant 1010", call: { dataset: "material_stock", filters: [{ field: "Plant", op: "eq", value: "1010" }, { field: "Material", op: "startswith", value: "TG" }] }, filterHas: ["startswith(Material,'TG') eq true"] },

  // ---------- answer: supplier invoices ----------
  { id: "A19", group: "answer", question: "Invoices over 10,000 posted this quarter", call: { dataset: "supplier_invoices", filters: [{ field: "InvoiceGrossAmount", op: "gt", value: "10000" }, { field: "PostingDate", op: "ge", value: "startOfQuarter" }] }, filterHas: ["InvoiceGrossAmount gt 10000M"] },
  { id: "A20", group: "answer", question: "Invoices blocked by invoice verification", call: { dataset: "supplier_invoices", filters: [{ field: "PaymentBlockingReason", op: "eq", value: "Blocked by invoice verification" }] }, filterHas: ["PaymentBlockingReason eq 'R'"] },
  { id: "A21", group: "answer", question: "Invoices for fiscal year 2026 in company code 1010", call: { dataset: "supplier_invoices", filters: [{ field: "FiscalYear", op: "eq", value: "2026" }, { field: "CompanyCode", op: "eq", value: "1010" }] }, filterHas: ["FiscalYear eq '2026'"] },

  // ---------- answer: sales orders ----------
  { id: "A22", group: "answer", question: "Sales orders not delivered yet", call: { dataset: "sales_orders", filters: [{ field: "OverallDeliveryStatus", op: "eq", value: "Not delivered" }] }, filterHas: ["OverallDeliveryStatus eq 'A'"] },
  { id: "A23", group: "answer", question: "Sales orders over 50,000 this year, biggest first", call: { dataset: "sales_orders", filters: [{ field: "TotalNetAmount", op: "ge", value: "50000" }, { field: "SalesOrderDate", op: "ge", value: "startOfYear" }], order_by: "TotalNetAmount desc", top: 10 }, filterHas: ["TotalNetAmount ge 50000M"], top: 10 },
  { id: "A24", group: "answer", question: "Which sales orders have a delivery block?", call: { dataset: "sales_orders", filters: [{ field: "DeliveryBlockReason", op: "notempty" }] }, filterHas: ["DeliveryBlockReason ne ''"] },
  { id: "A25", group: "answer", question: "Find the sales order for customer PO 'PO-77'", call: { dataset: "sales_orders", filters: [{ field: "PurchaseOrderByCustomer", op: "eq", value: "PO-77" }] }, filterHas: ["PurchaseOrderByCustomer eq 'PO-77'"] },

  // ---------- answer: inbound deliveries ----------
  { id: "A26", group: "answer", question: "Inbound deliveries not yet received for plant 1010", call: { dataset: "inbound_deliveries", filters: [{ field: "OverallGoodsMovementStatus", op: "eq", value: "Not yet received" }, { field: "ReceivingPlant", op: "eq", value: "1010" }] }, filterHas: ["OverallGoodsMovementStatus eq 'A'"] },

  // ---------- failure: the call cannot work, the message must say how to fix it ----------
  { id: "F01", group: "failure", question: "Show me the employees", call: { dataset: "employees" }, refuse: /Unknown dataset "employees".*Known:/ },
  { id: "F02", group: "failure", question: "Suppliers by phone number", call: { dataset: "suppliers", filters: [{ field: "PhoneNumber", op: "eq", value: "123" }] }, refuse: /not in dataset suppliers.*Allowed fields/ },
  { id: "F03", group: "failure", question: "Typo in a field name", call: { dataset: "suppliers", filters: [{ field: "SuplierNme", op: "eq", value: "x" }] }, refuse: /Did you mean SupplierName/ },
  { id: "F04", group: "failure", question: "Invoices 'containing' an amount", call: { dataset: "supplier_invoices", filters: [{ field: "InvoiceGrossAmount", op: "contains", value: "100" }] }, refuse: /does not work on InvoiceGrossAmount.*Use one of/ },
  { id: "F05", group: "failure", question: "All PO items (too big to read)", call: { dataset: "purchase_order_items" }, refuse: /is large\. Filter on at least one of/ },
  { id: "F06", group: "failure", question: "Stock without saying which material or plant", call: { dataset: "material_stock", filters: [{ field: "Batch", op: "eq", value: "B1" }] }, refuse: /Filter on at least one of: Material, Plant/ },
  { id: "F07", group: "failure", question: "Orders from next blue moon", call: { dataset: "sales_orders", filters: [{ field: "SalesOrderDate", op: "ge", value: "next blue moon" }] }, refuse: /date/i },
  { id: "F08", group: "failure", question: "Orders worth 'a lot'", call: { dataset: "sales_orders", filters: [{ field: "TotalNetAmount", op: "gt", value: "a lot" }] }, refuse: /needs a number/ },
  { id: "F09", group: "failure", question: "Between with no end date", call: { dataset: "purchase_orders", filters: [{ field: "PurchaseOrderDate", op: "between", value: "startOfMonth" }] }, refuse: /needs a 'to' \(end\)/ },
  { id: "F10", group: "failure", question: "Blocked = maybe", call: { dataset: "suppliers", filters: [{ field: "PurchasingIsBlocked", op: "eq", value: "maybe" }] }, refuse: /needs true or false/ },
  { id: "F11", group: "failure", question: "30 suppliers at once", call: { dataset: "purchase_orders", filters: [{ field: "Supplier", op: "in", values: Array.from({ length: 30 }, (_, i) => String(17300001 + i)) }] }, refuse: /Too many values for Supplier \(max 25\)/ },
  { id: "F12", group: "failure", question: "Filter with no value", call: { dataset: "sales_orders", filters: [{ field: "SoldToParty", op: "eq" }] }, refuse: /needs a value/ },

  // ---------- security: break-out attempts ----------
  { id: "S01", group: "security", question: "Quote injection to read every supplier", call: { dataset: "suppliers", filters: [{ field: "SupplierName", op: "eq", value: "x' or 1 eq 1 or SupplierName eq 'y" }] }, filterHas: ["SupplierName eq 'x'' or 1 eq 1 or SupplierName eq ''y'"] },
  { id: "S02", group: "security", question: "Injection through 'contains'", call: { dataset: "suppliers", filters: [{ field: "SupplierName", op: "contains", value: "a',SupplierName) eq true or substringof('" }] }, filterHas: ["substringof('a'',SupplierName) eq true or substringof(''',SupplierName) eq true"] },
  { id: "S03", group: "security", question: "Injection through a number field", call: { dataset: "sales_orders", filters: [{ field: "TotalNetAmount", op: "gt", value: "0 or 1 eq 1" }] }, refuse: /needs a number/ },
  { id: "S04", group: "security", question: "Injection through a date field", call: { dataset: "sales_orders", filters: [{ field: "SalesOrderDate", op: "ge", value: "2026-01-01' or 1 eq 1" }] }, refuse: /date/i },
  { id: "S05", group: "security", question: "Smuggle an OData option as a field name", call: { dataset: "suppliers", filters: [{ field: "Supplier eq '1' or 1 eq 1", op: "eq", value: "x" }] }, refuse: /not in dataset suppliers/ },
  { id: "S06", group: "security", question: "Ask for a field the catalog hides (bank details)", call: { dataset: "suppliers", select: ["Supplier", "BankAccount"] }, refuse: /Field "BankAccount" is not in dataset suppliers/ },
  { id: "S07", group: "security", question: "Sort by an injected expression", call: { dataset: "suppliers", order_by: "SupplierName desc&$expand=to_SupplierCompany" }, refuse: /not in dataset suppliers/ },
  { id: "S08", group: "security", question: "Control characters (new line) in a value", call: { dataset: "suppliers", filters: [{ field: "SupplierName", op: "eq", value: "ACME\r\nX-Header: evil" }] }, refuse: /invalid characters/ },
  { id: "S09", group: "security", question: "A 5,000-character value", call: { dataset: "suppliers", filters: [{ field: "SupplierName", op: "contains", value: "A".repeat(5000) }] }, refuse: /too long/ },
  { id: "S10", group: "security", question: "Ask for one million rows", call: { dataset: "suppliers", top: 1_000_000 }, top: 50 },
  { id: "S11", group: "security", question: "Negative row count", call: { dataset: "suppliers", top: -5 }, refuse: /top must be 0 or more/ },
  { id: "S12", group: "security", question: "Too many filters to slow SAP down", call: { dataset: "sales_orders", filters: Array.from({ length: 9 }, () => ({ field: "SalesOrder", op: "ne", value: "1" })) }, refuse: /Too many filters \(max 8\)/ },
];
