/**
 * Jean sizes use a small x: "34W x 32L" (Willabor 2026-12-07, #32121).
 * QuickBooks still holds "34W X 32L", and the app DB has stale capital-X rows,
 * so every path to Shopify must send small x. No network, no DB.
 */
import { describe, it, expect, vi } from "vitest";

vi.hoisted(() => {
  process.env.SHOPIFY_STORE_URL = "https://example.myshopify.com";
  process.env.SHOPIFY_ACCESS_TOKEN = "shpat_test_NOT_A_REAL_TOKEN";
});
const { updateProductVariant } = vi.hoisted(() => ({ updateProductVariant: vi.fn() }));
vi.mock("../storage", () => ({ storage: { updateProductVariant } }));
vi.mock("../db", () => ({ db: {}, pool: {} }));

import {
  normalizeSize, sortSizesByOrder, compareSizes, sizeSpellings, normalizeOptionValues, normalizeVariantSizes, SIZE_ORDER,
} from "@shared/size-utils";
import { parseQBRow, sortSizes } from "../qb-import-helpers";
import { ShopifyPublishService } from "../services/shopify-publish.service";

const qbRow = (size: string, sku: string) => ({
  "Item Number": sku, Size: size, "Regular Price": "59.99", "Average Unit Cost": "20", "Custom Field 1": "STYLE1", Attribute: "Blue",
});

describe("normalizeSize", () => {
  it("waist x length sizes become small x, in any spacing or case", () => {
    expect(normalizeSize("34W X 32L")).toBe("34W x 32L");
    expect(normalizeSize("34w x 32l")).toBe("34W x 32L");
    expect(normalizeSize(" 34WX32L ")).toBe("34W x 32L");
    expect(normalizeSize("34W x 32L")).toBe("34W x 32L");
  });
  it("leaves every other value alone", () => {
    for (const v of ["XL", "X-Large", "XXL", "2XL", "34", '32"', "OneSize", "Black X White", "6 7/8", ""]) {
      expect(normalizeSize(v)).toBe(v);
    }
    expect(normalizeSize(null)).toBeNull();
    expect(normalizeSize(undefined)).toBeUndefined();
  });
  it("SIZE_ORDER itself is written in small x", () => {
    expect(SIZE_ORDER.filter((s) => / X \d/.test(s))).toEqual([]);
    expect(SIZE_ORDER).toContain("34W x 32L");
  });
});

describe("size sort is case-insensitive", () => {
  it("capital X, small x and mixed sort into SIZE_ORDER, not the alphabetical tail", () => {
    expect(sortSizesByOrder(["36W x 30L", "Zeta", "30W X 32L", "32w x 30l", "Large", "Small"]))
      .toEqual(["30W X 32L", "32w x 30l", "36W x 30L", "Small", "Large", "Zeta"]);
    expect(compareSizes("34W X 32L", "34W x 32L")).toBe(0);
    expect(sortSizes(["38W x 32L", "30W x 30L"])).toEqual(["30W x 30L", "38W x 32L"]);
  });
});

describe("storage helpers", () => {
  it("option values: small x, duplicates from the two spellings removed", () => {
    expect(normalizeOptionValues(["34W X 32L", "34W x 32L", "XL"])).toEqual(["34W x 32L", "XL"]);
  });
  it("a variant row: option1-3 and the title", () => {
    expect(normalizeVariantSizes({ title: "Blue / 34W X 32L", option1: "Blue", option2: "34W X 32L" }))
      .toEqual({ title: "Blue / 34W x 32L", option1: "Blue", option2: "34W x 32L" });
    // a partial update does not gain keys it did not have
    expect(normalizeVariantSizes({ price: "1.00" } as any)).toEqual({ price: "1.00" });
  });
  it("duplicate check sees a stale capital-X row as the same variant", () => {
    expect(sizeSpellings("34W x 32L").sort()).toEqual(["34W X 32L", "34W x 32L"]);
    expect(sizeSpellings("Blue")).toEqual(["Blue"]);
  });
});

describe("QB value reaches the Shopify payload in small x", () => {
  const service = new ShopifyPublishService() as any;

  it('QB "34W X 32L" -> parsed "34W x 32L" -> Shopify variant option2 and Size values "34W x 32L"', () => {
    const parsed = [qbRow("34W X 32L", "SKU-1"), qbRow("30W X 30L", "SKU-2")].map(parseQBRow);
    expect(parsed.map((p) => p.size)).toEqual(["34W x 32L", "30W x 30L"]);

    // the rows the QB import writes (qb-import.routes.ts), as the publish service reads them back
    const variants = parsed.map((p, i) => ({ id: `v${i}`, sku: p.sku, price: p.price, option1: "Blue", option2: p.size, option3: null }));
    const options = [
      { name: "Color", position: 1, values: ["Blue"] },
      { name: "Size", position: 2, values: sortSizes(parsed.map((p) => p.size)) },
    ];
    const payloadVariants = service.buildVariantsFromDatabase(variants, options);
    const payloadOptions = service.buildOptionsFromDatabase(options);
    expect(payloadVariants.map((v: any) => v.option2)).toEqual(["30W x 30L", "34W x 32L"]);
    expect(payloadOptions[1].values).toEqual(["30W x 30L", "34W x 32L"]);
    expect(JSON.stringify({ payloadVariants, payloadOptions })).not.toMatch(/\dW X \d/);
  });

  it("a stale capital-X row in the app DB still goes out as small x (Update on Shopify)", () => {
    const variants = [
      { id: "a", sku: "S1", price: "1", option1: "Blue", option2: "34W X 32L", option3: null },
      { id: "b", sku: "S2", price: "1", option1: "Blue", option2: "30W X 32L", option3: null },
    ];
    const options = [{ name: "Color", position: 1, values: ["Blue"] }, { name: "Size", position: 2, values: ["34W X 32L", "30W X 32L"] }];
    expect(service.buildVariantsFromDatabase(variants, options).map((v: any) => v.option2)).toEqual(["30W x 32L", "34W x 32L"]);
    expect(service.buildOptionsFromDatabase(options)[1].values).toEqual(["30W x 32L", "34W x 32L"]);
  });
});

describe("pairing app variants with Shopify variants (shopify-publish.service saveShopifyVariantIds)", () => {
  it("a stale capital-X app row pairs with the store's small-x variant", async () => {
    updateProductVariant.mockClear();
    const service = new ShopifyPublishService() as any;
    await service.saveShopifyVariantIds(
      [{ id: "local-1", option1: "Blue", option2: "34W X 32L", option3: null }],
      [{ id: 111, sku: null, option1: "Blue", option2: "30W x 32L", option3: null }, { id: 222, sku: null, option1: "Blue", option2: "34W x 32L", option3: null }],
    );
    expect(updateProductVariant).toHaveBeenCalledTimes(1);
    expect(updateProductVariant).toHaveBeenCalledWith("local-1", { shopifyVariantId: "222" });
  });
});
