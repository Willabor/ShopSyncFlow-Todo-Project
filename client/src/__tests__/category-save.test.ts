/** Content Studio never changes our saved category (Speedy, 2026-12-09). */
import { describe, it, expect } from "vitest";
import { ourCategoryForSave, statusFieldsForSave, metadataForUpdate } from "@/lib/category-fields";

describe("ourCategoryForSave", () => {
  it("update (Replace on ec8edfa1): no category in the PATCH body, so Boys-Bottoms-Jeans stays", () => {
    const body = { title: "x", ...ourCategoryForSave(true, "Boys-Bottoms-Jeans") };
    expect("category" in body).toBe(false);
    expect(JSON.stringify(body)).not.toContain("Jeans");
  });
  it("a new product gets the category from the order file, never the Google name", () => {
    expect(ourCategoryForSave(false, "Bottoms")).toEqual({ category: "Bottoms" });
    expect(ourCategoryForSave(false, "")).toEqual({});
  });
});

describe("statusFieldsForSave", () => {
  it("an update keeps the saved status / publish status (ec8edfa1 is linked to Shopify)", () => {
    expect(statusFieldsForSave(true)).toEqual({});
  });
  it("a new product starts as a local draft", () => {
    expect(statusFieldsForSave(false)).toEqual({ status: "local_draft", publishStatus: "not_published" });
  });
});

describe("metadataForUpdate (ChatDev F2: a Content Studio save kept wiping per-image alt text)", () => {
  const saved = {
    imageAlts: { "/uploads/a.jpg": "Front of the black stacked jeans", "/uploads/b.jpg": "Back pocket detail" },
    importedFrom: "qb",
    color: "Old",
  };
  const fromOrderFile = { styleNumber: "TB-1", color: "Black" };

  it("keeps imageAlts and every other saved key; order-file keys win", () => {
    const m = metadataForUpdate(saved, fromOrderFile, ["/uploads/a.jpg", "/uploads/b.jpg"]);
    expect(m.imageAlts).toEqual(saved.imageAlts);
    expect(m.importedFrom).toBe("qb");
    expect(m.color).toBe("Black");
    expect(m.styleNumber).toBe("TB-1");
  });
  it("an image that is gone after the save loses its alt; the others keep theirs", () => {
    const m = metadataForUpdate(saved, fromOrderFile, ["/uploads/a.jpg", "https://cdn/new.jpg"]);
    expect(m.imageAlts).toEqual({ "/uploads/a.jpg": "Front of the black stacked jeans" });
  });
  it("no saved metadata: just the order-file keys, no empty imageAlts", () => {
    expect(metadataForUpdate(null, fromOrderFile, [])).toEqual(fromOrderFile);
  });
});

describe("Content Studio's Replace uses metadataForUpdate", () => {
  it("confirmReplacement sets updateData.metadata through the merge (source check)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("client/src/pages/content-studio.tsx", "utf8").replace(/\r\n/g, "\n");
    const body = src.slice(src.indexOf("const confirmReplacement"), src.indexOf("method: \"PATCH\"", src.indexOf("const confirmReplacement")));
    expect(body).toContain("updateData.metadata = metadataForUpdate(comparisonData.current?.metadata");
  });
});
