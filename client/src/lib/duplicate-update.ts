/**
 * Fields Content Studio may write onto an EXISTING product when the user picks
 * "Update Existing" in the duplicate dialog (#9).
 *
 * Only the generated content goes over. Status, publish status, price, SKU,
 * vendor, images and metadata are NOT sent: the full "new product" payload
 * would reset a published product to local_draft / not_published (and a later
 * publish would then try to create it again), set price to wholesale, and
 * replace metadata (dropping image alt texts). Empty values are dropped too,
 * so a field the generator left blank never clears the existing value.
 */
export const CONTENT_UPDATE_FIELDS = [
  "title",
  "description",
  "metaTitle",
  "metaDescription",
  "focusKeyword",
  "generatedKeywords",
  "googleCategory",
  "shopifyCategoryId",
  "shopifyCategoryPath",
] as const;

export function contentUpdateFrom(productData: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of CONTENT_UPDATE_FIELDS) {
    const value = productData[key];
    if (value === null || value === undefined) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key] = value;
  }
  return out;
}
