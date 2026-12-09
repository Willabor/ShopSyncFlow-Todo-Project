/** Follow-up 3 (Speedy, 2026-12-09): Sync stores Shopify's altText per image URL. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { imageAltsAfterSync, sameImageAlts, altForImage, readImageAlts } from "../../shared/image-alts";

const cdn = (n: string) => `https://cdn.shopify.com/s/files/1/x/${n}.jpg`;

describe("imageAltsAfterSync", () => {
  it("ec8edfa1 case: alt set on Shopify is stored, so a Publish after a Sync sends it back", () => {
    const alts = imageAltsAfterSync({}, [
      { url: cdn("front"), altText: "Thrds boys ripped stacked jeans, black, front" },
      { url: cdn("back"), altText: "Thrds boys ripped stacked jeans, black, back" },
    ]);
    expect(alts).toEqual({
      [cdn("front")]: "Thrds boys ripped stacked jeans, black, front",
      [cdn("back")]: "Thrds boys ripped stacked jeans, black, back",
    });
    // what publish sends for that image after the Sync (not the title)
    expect(altForImage(cdn("front"), readImageAlts({ imageAlts: alts }), "TITLE")).toBe("Thrds boys ripped stacked jeans, black, front");
  });
  it("Shopify's alt wins over ours for the same image", () => {
    expect(imageAltsAfterSync({ imageAlts: { [cdn("a")]: "ours" } }, [{ url: cdn("a"), altText: "shopify" }])).toEqual({ [cdn("a")]: "shopify" });
  });
  it("no alt on Shopify: our saved alt for the same URL stays; gone images lose theirs", () => {
    const r = imageAltsAfterSync({ imageAlts: { [cdn("a")]: "ours", [cdn("gone")]: "old" } }, [{ url: cdn("a"), altText: "" }, { url: cdn("b"), altText: null }]);
    expect(r).toEqual({ [cdn("a")]: "ours" });
  });
  it("sameImageAlts ignores key order", () => {
    expect(sameImageAlts({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(sameImageAlts({ a: "1" }, { a: "2" })).toBe(false);
  });
});

describe("shopify-import.service.ts uses it (source check)", () => {
  const src = readFileSync("server/services/shopify-import.service.ts", "utf8").replace(/\r\n/g, "\n");
  it("update path: alt change is detected, written into metadata.imageAlts, and triggers the update", () => {
    expect(src).toContain("const newImageAlts = imageAltsAfterSync(existingProduct.metadata");
    expect(src).toContain("|| bulletPointsChanged || imageAltsChanged || imageIdsChanged) {");
    // other metadata keys kept; the alt map replaced (images-by-id branch also writes shopifyImageIds here)
    expect(src).toContain("const { imageAlts: _old, ...rest } = savedMeta;");
    expect(src).toContain("...(Object.keys(newImageAlts).length > 0 ? { imageAlts: newImageAlts } : {}),");
  });
  it("create path: the first import stores the alts too", () => {
    expect(src).toContain("const alts = imageAltsAfterSync(null, shopifyProduct.images.edges.map((e) => e.node));");
  });
});
