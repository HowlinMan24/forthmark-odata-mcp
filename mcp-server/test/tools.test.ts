import { describe, expect, it } from "vitest";
import { InputError } from "../src/odata.js";
import { searchSuppliers } from "../src/tools/suppliers.js";
import { getPurchaseOrders } from "../src/tools/purchaseOrders.js";
import { getSalesOrders, statusText } from "../src/tools/salesOrders.js";
import { decodedQuery, fakeSap, fixture } from "./helpers.js";

describe("search_suppliers", () => {
  it("finds suppliers by name and adds country/city in one extra call", async () => {
    const { sap, calls } = fakeSap({
      A_Supplier: { body: fixture("suppliers") },
      A_BusinessPartnerAddress: { body: fixture("addresses") },
    });
    const res = await searchSuppliers(sap, { name: "Domestic" });
    expect(res).toEqual([
      { supplierId: "17300001", name: "Domestic US Supplier 1", country: "US", city: "Palo Alto" },
      { supplierId: "17300002", name: "Domestic US Supplier 2", country: "US", city: "New York" },
    ]);
    expect(calls).toHaveLength(2);
    expect(decodedQuery(calls[0].url)).toContain("$filter=substringof('Domestic',SupplierName)");
    expect(decodedQuery(calls[1].url)).toContain("BusinessPartner eq '17300001' or BusinessPartner eq '17300002'");
  });

  it("escapes an injection attempt in the name", async () => {
    const { sap, calls } = fakeSap({ A_Supplier: { body: '{"d":{"results":[]}}' } });
    await searchSuppliers(sap, { name: "x',SupplierName) or (1 eq 1" });
    expect(decodedQuery(calls[0].url)).toContain("substringof('x'',SupplierName) or (1 eq 1',SupplierName)");
  });

  it("needs a name or an ID", async () => {
    const { sap } = fakeSap({});
    await expect(searchSuppliers(sap, {})).rejects.toThrow(InputError);
  });

  it("returns an empty list without the address call when nothing matches", async () => {
    const { sap, calls } = fakeSap({ A_Supplier: { body: '{"d":{"results":[]}}' } });
    expect(await searchSuppliers(sap, { supplierId: "999" })).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

describe("get_purchase_orders", () => {
  it("filters by supplier, newest first, and cleans the rows", async () => {
    const { sap, calls } = fakeSap({ A_PurchaseOrder: { body: fixture("purchase-orders") } });
    const res = await getPurchaseOrders(sap, { supplierId: "17300001", limit: 5 });
    expect(res[0]).toEqual({
      purchaseOrder: "4500000010", supplierId: "17300001", date: "2023-11-15",
      companyCode: "1710", currency: "USD", type: "NB",
    });
    const q = decodedQuery(calls[0].url);
    expect(q).toContain("$filter=Supplier eq '17300001'");
    expect(q).toContain("$top=5");
    expect(q).toContain("$orderby=PurchaseOrderDate desc");
  });

  it("rejects an unsafe supplier ID before calling SAP", async () => {
    const { sap, calls } = fakeSap({});
    await expect(getPurchaseOrders(sap, { supplierId: "1' or '1' eq '1" })).rejects.toThrow(InputError);
    expect(calls).toHaveLength(0);
  });
});

describe("get_sales_orders", () => {
  it("gets one order with readable status", async () => {
    const { sap, calls } = fakeSap({ A_SalesOrder: { body: fixture("sales-orders") } });
    const [order] = await getSalesOrders(sap, { salesOrder: "1" });
    expect(order).toEqual({
      salesOrder: "1", customerId: "17100001", date: "2023-11-15", netAmount: 52.65,
      currency: "USD", status: "Completed", deliveryStatus: "In progress (partially processed)",
    });
    expect(decodedQuery(calls[0].url)).toContain("$top=1");
  });

  it("filters by customer", async () => {
    const { sap, calls } = fakeSap({ A_SalesOrder: { body: fixture("sales-orders") } });
    await getSalesOrders(sap, { customerId: "17100001" });
    expect(decodedQuery(calls[0].url)).toContain("$filter=SoldToParty eq '17100001'");
  });

  it("refuses both filters at once", async () => {
    const { sap } = fakeSap({});
    await expect(getSalesOrders(sap, { salesOrder: "1", customerId: "2" })).rejects.toThrow(InputError);
  });

  it("maps status codes", () => {
    expect(statusText("A")).toMatch(/Open/);
    expect(statusText("")).toBe("Not relevant");
    expect(statusText("Z")).toBe("Unknown (Z)");
  });
});
