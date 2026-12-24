#!/usr/bin/env node
// Step 1 of the demo: check the SAP sandbox works with your key, save sample answers
// and print real IDs to use in the demo questions.
//
// Usage (from the repo root):
//   node --env-file=mcp-server/.env scripts/fetch-samples.mjs
// Needs SAP_API_KEY in mcp-server/.env. The key is never printed or saved.

import { mkdirSync, writeFileSync } from "node:fs";

const key = process.env.SAP_API_KEY;
if (!key) {
  console.error("SAP_API_KEY is not set. Put it in mcp-server/.env (see mcp-server/.env.example).");
  process.exit(1);
}
const base = process.env.SAP_BASE_URL || "https://sandbox.api.sap.com/s4hanacloud/sap/opu/odata/sap";

const calls = {
  suppliers: "API_BUSINESS_PARTNER/A_Supplier?$top=10&$select=Supplier,SupplierName",
  "purchase-orders":
    "API_PURCHASEORDER_PROCESS_SRV/A_PurchaseOrder?$top=10&$orderby=PurchaseOrderDate%20desc&$select=PurchaseOrder,Supplier,PurchaseOrderDate,CompanyCode,DocumentCurrency,PurchaseOrderType",
  "sales-orders":
    "API_SALES_ORDER_SRV/A_SalesOrder?$top=10&$orderby=SalesOrderDate%20desc&$select=SalesOrder,SoldToParty,SalesOrderDate,TotalNetAmount,TransactionCurrency,OverallSDProcessStatus,OverallTotalDeliveryStatus",
};

async function get(path) {
  const res = await fetch(`${base}/${path}${path.includes("?") ? "&" : "?"}$format=json`, {
    headers: { APIKey: key, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path.split("?")[0]}`);
  return res.json();
}

mkdirSync("samples", { recursive: true });
const data = {};
let failed = false;
for (const [name, path] of Object.entries(calls)) {
  try {
    data[name] = await get(path);
    writeFileSync(`samples/${name}.json`, JSON.stringify(data[name], null, 2));
    console.log(`OK   ${name}: ${data[name].d.results.length} rows -> samples/${name}.json`);
  } catch (err) {
    failed = true;
    console.log(`FAIL ${name}: ${err.message}`);
  }
}

// Supplier addresses for the suppliers we found (country/city for the demo question).
const suppliers = data.suppliers?.d.results ?? [];
if (suppliers.length) {
  const filter = suppliers.slice(0, 10).map((s) => `BusinessPartner eq '${s.Supplier}'`).join(" or ");
  try {
    data.addresses = await get(
      `API_BUSINESS_PARTNER/A_BusinessPartnerAddress?$top=30&$select=BusinessPartner,Country,CityName&$filter=${encodeURIComponent(filter)}`,
    );
    writeFileSync("samples/addresses.json", JSON.stringify(data.addresses, null, 2));
    console.log(`OK   addresses: ${data.addresses.d.results.length} rows -> samples/addresses.json`);
  } catch (err) {
    failed = true;
    console.log(`FAIL addresses: ${err.message}`);
  }
}

// Which suppliers actually have purchase orders? Those make the best demo questions.
const poBySupplier = new Map();
for (const po of data["purchase-orders"]?.d.results ?? []) {
  poBySupplier.set(po.Supplier, (poBySupplier.get(po.Supplier) ?? 0) + 1);
}
const addr = new Map((data.addresses?.d.results ?? []).map((a) => [a.BusinessPartner, a]));

console.log("\nSuppliers (ID, name, country, POs in the last 10):");
for (const s of suppliers) {
  const a = addr.get(s.Supplier);
  console.log(`  ${s.Supplier}  ${s.SupplierName}  ${a?.Country ?? "?"}  ${poBySupplier.get(s.Supplier) ?? 0}`);
}
console.log("\nSuppliers seen on recent purchase orders:", [...poBySupplier.keys()].join(", ") || "none");
console.log("Sales orders:", (data["sales-orders"]?.d.results ?? []).slice(0, 5).map((o) => `${o.SalesOrder} (${o.OverallSDProcessStatus})`).join(", "));
console.log("\nNext: put the best IDs into agent/example-questions.md.");
process.exit(failed ? 1 : 0);
