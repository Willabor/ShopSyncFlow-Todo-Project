import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain .mjs script without types
import { PRODUCT_NODE_FIELDS, assertQueryOnly, diffJson } from "../scripts/api-version-read-check.mjs";

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

describe("#4 api-version-read-check script", () => {
  it("reads exactly the product fields the import service reads", () => {
    const src = readFileSync(join(__dirname, "../services/shopify-import.service.ts"), "utf8");
    expect(squash(src)).toContain(squash(PRODUCT_NODE_FIELDS));
  });

  it("refuses anything that is not a query", () => {
    expect(() => assertQueryOnly("query A { shop { name } }")).not.toThrow();
    expect(() => assertQueryOnly("mutation productUpdate { x }")).toThrow(/non-query/);
    expect(() => assertQueryOnly("{ shop { name } }")).toThrow(/non-query/);
    expect(() => assertQueryOnly("query A { a } mutation B { b }")).toThrow(/non-query/);
  });

  it("lists every differing field path", () => {
    expect(diffJson({ a: 1, v: [{ sku: "x" }] }, { a: 1, v: [{ sku: "x" }] })).toEqual([]);
    expect(diffJson({ a: 1, v: [{ sku: "x" }] }, { a: 2, v: [{ sku: "y" }, { sku: "z" }], n: null })).toEqual([
      "a: 1 → 2",
      "n: undefined → null",
      "v[0].sku: \"x\" → \"y\"",
      "v[1]: undefined → {\"sku\":\"z\"}",
    ]);
  });
});
