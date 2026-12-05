import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error plain .mjs script without types
import { PRODUCT_NODE_FIELDS, assertQueryOnly, diffJson, readSanity } from "../scripts/api-version-read-check.mjs";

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

  it("does not count an empty or failed read as a pass", () => {
    const good = {
      restStatus: 200,
      rest: { variants: [{}, {}], images: [{}] },
      graphql: { variants: { edges: [{}, {}] }, images: { edges: [{}] } },
      graphqlErrors: [],
    };
    expect(readSanity(good)).toMatchObject({ restStatus: 200, restVariants: 2, restImages: 1, graphqlVariants: 2, graphqlImages: 1, problems: [] });

    const notFound = { restStatus: 404, rest: null, graphql: null, graphqlErrors: [] };
    expect(readSanity(notFound).problems).toEqual([
      "REST status 404", "REST returned no product", "GraphQL returned no product",
      "REST returned 0 variants", "GraphQL returned 0 variants",
    ]);
    expect(readSanity({ ...good, graphqlErrors: [{ message: "x" }] }).problems).toEqual(["1 GraphQL error(s)"]);
  });
});
