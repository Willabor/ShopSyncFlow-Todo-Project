/** ChatDev note: the duplicate dialog's "Update Existing" PUT to a route that does not exist. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("duplicate dialog", () => {
  const dialog = readFileSync("client/src/components/product-duplicate-dialog.tsx", "utf8");
  const studio = readFileSync("client/src/pages/content-studio.tsx", "utf8");
  it("has no update action; it opens the existing product instead (nothing written)", () => {
    expect(dialog).not.toMatch(/onUpdate/);
    expect(dialog).toContain("Open Existing Product");
    expect(dialog).toContain("/products/${result.matches[0].id}/edit");
  });
  it("Content Studio no longer PUTs to /api/products/:id (no such route; PATCH is the update)", () => {
    expect(studio).not.toMatch(/method:\s*"PUT"/);
    expect(studio).not.toContain("handleDuplicateUpdate");
  });
});
