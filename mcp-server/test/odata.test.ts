import { describe, expect, it } from "vitest";
import { buildQueryString, clampLimit, InputError, odataString, parseODataDate, safeId } from "../src/odata.js";

describe("odata helpers", () => {
  it("accepts normal SAP IDs", () => {
    expect(safeId(" 17300001 ")).toBe("17300001");
  });

  it.each(["1' or '1' eq '1", "a b", "x/y", "", "123456789012345678901"])("rejects unsafe ID %j", (bad) => {
    expect(() => safeId(bad)).toThrow(InputError);
  });

  it("escapes single quotes in search text", () => {
    expect(odataString("O'Brien")).toBe("'O''Brien'");
    expect(odataString("x') or (1 eq 1")).toBe("'x'') or (1 eq 1'");
  });

  it("rejects empty, too long and control characters", () => {
    expect(() => odataString("  ")).toThrow(InputError);
    expect(() => odataString("a".repeat(61))).toThrow(InputError);
    expect(() => odataString("a\nb")).toThrow(InputError);
  });

  it("clamps limits", () => {
    expect(clampLimit(undefined)).toBe(10);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(500)).toBe(50);
  });

  it("builds an encoded query string with spaces as %20", () => {
    const qs = buildQueryString({ filter: "Supplier eq 'A1'", select: ["A", "B"], top: 5, orderby: "A desc" });
    expect(qs).toBe("$filter=Supplier%20eq%20'A1'&$select=A%2CB&$top=5&$orderby=A%20desc&$format=json");
  });

  it("parses OData v2 dates", () => {
    expect(parseODataDate("/Date(1700006400000)/")).toBe("2023-11-15");
    expect(parseODataDate("/Date(1700006400000+0000)/")).toBe("2023-11-15");
    expect(parseODataDate("2024-01-02T00:00:00")).toBe("2024-01-02");
    expect(parseODataDate(null)).toBeNull();
  });
});
