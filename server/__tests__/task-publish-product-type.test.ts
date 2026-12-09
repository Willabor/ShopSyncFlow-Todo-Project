/**
 * Task-publish path (tasks.routes.ts:402/:1013 -> server/shopify.ts) sent the
 * category column as product_type (Speedy, 2026-12-09). It now sends our product type.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shopifyProductTypeOf } from "../services/shopify-publish-mapping";

describe("shopifyProductTypeOf", () => {
  it("a product with category 'Jeans' (Google name) and type Boys-Bottoms-Jeans goes out as Boys-Bottoms-Jeans", () => {
    expect(shopifyProductTypeOf({ productType: "Boys-Bottoms-Jeans", category: "Jeans" })).toBe("Boys-Bottoms-Jeans");
  });
  it("category only as a fallback when no product type is set", () => {
    expect(shopifyProductTypeOf({ productType: "", category: "Boys-Bottoms-Jeans" })).toBe("Boys-Bottoms-Jeans");
    expect(shopifyProductTypeOf({ productType: null, category: null })).toBe("");
  });
});

describe("server/shopify.ts uses it on CREATE and for the size-chart rule", () => {
  const src = readFileSync(join(__dirname, "..", "shopify.ts"), "utf8").replace(/\r\n/g, "\n");
  it("productType comes from shopifyProductTypeOf, not product.category", () => {
    expect(src).toContain("productType: shopifyProductTypeOf(product),");
    expect(src).not.toMatch(/productType:\s*product\.category/);
  });
});
