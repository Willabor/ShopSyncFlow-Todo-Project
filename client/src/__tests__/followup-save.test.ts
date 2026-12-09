/** Follow-ups after ChatDev's PASS on 0b78352 (Speedy, 2026-12-09). */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { seoFieldsForSave, metadataForUpdate } from "@/lib/category-fields";

describe("1. Replace keeps saved SEO fields that were not set in this session", () => {
  const none = { metaTitle: "", metaDescription: "", focusKeyword: "Thrds Boys Stacked Ripped Jeans", focusKeywordSetByUser: false };

  it("update, nothing generated, keyword untouched: no SEO field in the PATCH body", () => {
    const body = seoFieldsForSave(true, none);
    expect(body).toEqual({});
    expect("metaTitle" in body || "metaDescription" in body || "focusKeyword" in body).toBe(false);
  });
  it("update: only the fields set in this session are sent", () => {
    expect(seoFieldsForSave(true, { ...none, metaDescription: "New meta." })).toEqual({ metaDescription: "New meta." });
    expect(seoFieldsForSave(true, { ...none, focusKeyword: "stacked jeans", focusKeywordSetByUser: true })).toEqual({ focusKeyword: "stacked jeans" });
  });
  it("new product: all three as before (null when empty)", () => {
    expect(seoFieldsForSave(false, none)).toEqual({ metaTitle: null, metaDescription: null, focusKeyword: "Thrds Boys Stacked Ripped Jeans" });
  });
  it("Content Studio uses it; no fixed `|| null` SEO fields left (source check)", () => {
    const src = readFileSync("client/src/pages/content-studio.tsx", "utf8");
    expect(src).toContain("...seoFieldsForSave(!!originalProductId, {");
    expect(src).not.toMatch(/metaDescription: metaDescription \|\| null/);
    expect(src).toContain("onSelectKeyword={setFocusKeywordByUser}");
  });
});

describe("2. keep original images: every saved alt stays", () => {
  const saved = { imageAlts: { "/uploads/a.jpg": "Front", "/uploads/b.jpg": "Back" } };
  it("empty comparison image list (images only in the media table): alts are NOT dropped", () => {
    expect(metadataForUpdate(saved, {}, null).imageAlts).toEqual(saved.imageAlts);
  });
  it("Content Studio passes null when the original images are kept (source check)", () => {
    const src = readFileSync("client/src/pages/content-studio.tsx", "utf8");
    expect(src).toMatch(/keepOriginalImages\s*\n?\s*\? null/);
  });
});
