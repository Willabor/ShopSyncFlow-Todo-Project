import { cleanImageAlts, readImageAlts } from "@shared/image-alts";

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

/**
 * The PATCH body when Content Studio (manual mode, from Product Edit) replaces
 * an EXISTING product's content after the comparison dialog.
 *
 * It used to send the whole "new product" payload, which:
 * - replaced `metadata` with CSV-style keys, dropping `metadata.imageAlts`;
 * - reset status/publishStatus to local_draft/not_published on a live product;
 * - set price to "0" (manual mode has wholesalePrice 0) and cleared the SKU;
 * - wrote the placeholder style number (the product id or MANUAL-<time>).
 *
 * Now it sends only what the dialog shows the user: the generated content,
 * category, vendor and a real style number, plus the images only when the user
 * chose the new ones. Existing metadata is kept; alt texts are kept for every
 * image the product still has.
 */
export function replacementUpdateFrom(args: {
  next: Record<string, unknown>;
  current: Record<string, unknown>;
  productId: string;
  keepOriginalImages: boolean;
}): Record<string, unknown> {
  const { next, current, productId, keepOriginalImages } = args;
  const out: Record<string, unknown> = contentUpdateFrom(next);

  const category = typeof next.category === "string" ? next.category.trim() : "";
  if (category) out.category = category;

  const vendor = typeof next.vendor === "string" ? next.vendor.trim() : "";
  if (vendor && vendor !== "Unknown") out.vendor = vendor;

  const style = typeof next.styleNumber === "string" ? next.styleNumber.trim() : "";
  if (style && style !== productId && !/^MANUAL-\d+$/.test(style)) out.styleNumber = style;

  const newImages = Array.isArray(next.images) ? (next.images as unknown[]).filter((u): u is string => typeof u === "string" && u.length > 0) : [];
  if (!keepOriginalImages && newImages.length > 0) {
    out.images = newImages;
    const currentMeta = current.metadata && typeof current.metadata === "object" && !Array.isArray(current.metadata)
      ? (current.metadata as Record<string, unknown>)
      : {};
    out.metadata = { ...currentMeta, imageAlts: cleanImageAlts(readImageAlts(currentMeta), newImages) };
  }

  out.aiGenerated = true;
  out.aiGeneratedAt = new Date().toISOString();
  return out;
}
