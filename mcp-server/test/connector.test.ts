import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVICE as BP } from "../src/tools/suppliers.js";
import { SERVICE as PO } from "../src/tools/purchaseOrders.js";
import { SERVICE as SO } from "../src/tools/salesOrders.js";

const spec = JSON.parse(readFileSync(new URL("../../connector/apiDefinition.swagger.json", import.meta.url), "utf8"));
const props = JSON.parse(readFileSync(new URL("../../connector/apiProperties.json", import.meta.url), "utf8"));

describe("Copilot Studio connector definition", () => {
  it("only has GET operations (read-only)", () => {
    const methods = Object.values(spec.paths).flatMap((p) => Object.keys(p as object));
    expect(methods).toEqual(["get", "get", "get", "get"]);
  });

  it("uses the same SAP services as the MCP server", () => {
    const services = new Set(Object.keys(spec.paths).map((p) => p.split("/")[1]));
    expect([...services].sort()).toEqual([BP, PO, SO].sort());
  });

  it("sends the API key as the APIKey header", () => {
    expect(spec.securityDefinitions["API Key"]).toEqual({ type: "apiKey", in: "header", name: "APIKey" });
    expect(props.properties.connectionParameters.api_key.type).toBe("securestring");
  });

  it("gives every operation an ID, summary and description for the agent", () => {
    for (const path of Object.values(spec.paths) as Array<{ get: Record<string, string> }>) {
      expect(path.get.operationId).toMatch(/^Get/);
      expect(path.get.summary.length).toBeGreaterThan(5);
      expect(path.get.description.length).toBeGreaterThan(40);
    }
  });

  it("contains no secrets", () => {
    const raw = JSON.stringify(spec) + JSON.stringify(props);
    expect(raw).not.toMatch(/[A-Za-z0-9]{32,}/);
  });
});
