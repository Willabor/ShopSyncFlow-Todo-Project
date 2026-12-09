/** Content Studio never changes our saved category (Speedy, 2026-12-09). */
import { describe, it, expect } from "vitest";
import { ourCategoryForSave } from "@/lib/category-fields";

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
