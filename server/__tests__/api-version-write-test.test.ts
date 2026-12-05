import { describe, it, expect, vi, afterEach } from "vitest";
// @ts-expect-error plain .mjs script without types
import { TEST_PRODUCT, createBody, checkReadBack, resolveVersion, UPDATE, PRODUCT_UPDATE_MUTATION } from "../scripts/api-version-write-test.mjs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

describe("#4 write-test script (never run in tests)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("creates only the agreed throwaway draft: unpublished, untracked, no stock, no collections, no metafields", () => {
    const p = createBody().product;
    expect(p).toMatchObject({ title: "ZZ TEST ShopSyncFlow API check - do not use", handle: "zz-test-shopsyncflow-api-check", vendor: "TEST", status: "draft", published: false });
    expect(p.variants).toHaveLength(1);
    expect(p.variants[0].inventory_management).toBeNull();
    expect(p.variants[0]).not.toHaveProperty("inventory_quantity");
    expect(p.variants[0]).not.toHaveProperty("sku");
    expect(p).not.toHaveProperty("metafields");
    expect(p).not.toHaveProperty("collections");
  });

  it("uses the #4 productUpdate(product:) form", () => {
    expect(PRODUCT_UPDATE_MUTATION).toContain("productUpdate(product: $product)");
    expect(PRODUCT_UPDATE_MUTATION).toContain("ProductUpdateInput!");
  });

  it("uses the app's version rule", () => {
    expect(resolveVersion(undefined)).toBe("2026-01");
    expect(resolveVersion("2026-10")).toBe("2026-10");
    expect(resolveVersion("bogus")).toBe("2026-01");
  });

  it("checks the read-back field by field", () => {
    const good = {
      title: TEST_PRODUCT.title, handle: TEST_PRODUCT.handle, vendor: "TEST", status: "DRAFT",
      descriptionHtml: UPDATE.descriptionHtml, seo: { title: UPDATE.seoTitle, description: UPDATE.seoDescription },
      variants: { nodes: [{ sku: null, inventoryItem: { tracked: false } }] }, collections: { nodes: [] },
    };
    expect(checkReadBack(good)).toEqual([]);
    expect(checkReadBack({ ...good, seo: { title: "x", description: UPDATE.seoDescription } })).toEqual([`seo.title: expected "${UPDATE.seoTitle}", got "x"`]);
    expect(checkReadBack(null)).toEqual(["product not found on read-back"]);
  });

  it("without --confirm-write prints the plan and sends nothing", () => {
    const out = execFileSync(process.execPath, [join(__dirname, "../scripts/api-version-write-test.mjs")], {
      env: { PATH: process.env.PATH, SHOPIFY_STORE_URL: "http://127.0.0.1:9", SHOPIFY_ACCESS_TOKEN: "x" },
      stdio: ["ignore", "pipe", "pipe"],
    }).toString();
    expect(JSON.parse(out).mode).toBe("PLAN ONLY (nothing sent)");
  });
});
