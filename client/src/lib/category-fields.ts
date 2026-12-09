import { readImageAlts, cleanImageAlts } from "@shared/image-alts";
/**
 * Product fields for the Shopify taxonomy category chosen in Content Studio.
 *
 * Content Studio stored the pick only in `googleCategory`, which reaches
 * Shopify as a custom metafield; the product's real Shopify category comes from
 * `shopifyCategoryId` (#7). Prefer the full GID (what Product Edit stores);
 * fall back to the short taxonomy id, which the publish path also accepts.
 * Returns {} when nothing is picked, so an update never clears a saved category.
 */
export function shopifyCategoryFieldsFrom(
  category: { id?: string | null; gid?: string | null; path?: string | null } | null | undefined
): { shopifyCategoryId?: string; shopifyCategoryPath?: string } {
  const id = (category?.gid || category?.id || "").trim();
  if (!id) return {};
  const fields: { shopifyCategoryId: string; shopifyCategoryPath?: string } = { shopifyCategoryId: id };
  if (category?.path) fields.shopifyCategoryPath = category.path;
  return fields;
}

/**
 * Our own category column on a Content Studio save (Speedy, 2026-12-09): Content
 * Studio never changes a saved category (it is the house type, e.g.
 * "Boys-Bottoms-Jeans", used by sale and collection rules). The Google category
 * goes only to googleCategory. An update sends no category; a NEW product gets
 * the category detected from the order file, never the Google name.
 */
export function ourCategoryForSave(isUpdate: boolean, detectedCategory?: string | null): { category?: string } {
  if (isUpdate) return {};
  const c = (detectedCategory ?? "").trim();
  return c ? { category: c } : {};
}

/**
 * Status on a Content Studio save (Speedy, 2026-12-09): it set status
 * "local_draft" + publishStatus "not_published" as fixed values, also on a
 * product already linked to Shopify, so Product Edit offered "Publish" instead
 * of "Update on Shopify". Only a NEW product starts as a local draft.
 */
export function statusFieldsForSave(isUpdate: boolean): { status?: string; publishStatus?: string } {
  return isUpdate ? {} : { status: "local_draft", publishStatus: "not_published" };
}

/**
 * Metadata on a Content Studio UPDATE (ChatDev F2). The PATCH replaces the whole
 * metadata jsonb, and Content Studio built a new object from the order file -
 * the per-image alt text (imageAlts, set on Product Edit) was wiped, and the
 * next publish sent the title as every alt. Now: keep every saved key, lay the
 * order-file keys on top, and keep the alt text of every image the product
 * still has after the save.
 */
export function metadataForUpdate(
  current: unknown,
  fromOrderFile: Record<string, unknown>,
  // null = the images do not change ("keep original images"): every saved alt stays
  imagesAfterSave: readonly string[] | null,
): Record<string, unknown> {
  const saved = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  const merged: Record<string, unknown> = { ...saved, ...fromOrderFile };
  const savedAlts = readImageAlts(saved);
  const alts = imagesAfterSave === null ? savedAlts : cleanImageAlts(savedAlts, imagesAfterSave);
  if (Object.keys(alts).length > 0) merged.imageAlts = alts;
  else delete merged.imageAlts;
  return merged;
}

/**
 * SEO fields on a Content Studio save (ChatDev note 1, Speedy follow-up 1).
 * Replace sent metaTitle / metaDescription / focusKeyword as null when they were
 * not generated or edited in that session, which blanked our saved values. On an
 * UPDATE a field is sent only when it was set in this session (non-empty);
 * a new product gets all three (null when empty), as before.
 */
export function seoFieldsForSave(
  isUpdate: boolean,
  v: { metaTitle: string; metaDescription: string; focusKeyword: string; focusKeywordSetByUser: boolean },
): { metaTitle?: string | null; metaDescription?: string | null; focusKeyword?: string | null } {
  if (!isUpdate) {
    return { metaTitle: v.metaTitle || null, metaDescription: v.metaDescription || null, focusKeyword: v.focusKeyword || null };
  }
  const out: { metaTitle?: string; metaDescription?: string; focusKeyword?: string } = {};
  if (v.metaTitle.trim()) out.metaTitle = v.metaTitle;
  if (v.metaDescription.trim()) out.metaDescription = v.metaDescription;
  // The keyword field starts as "<vendor> <product name>"; that default is not a choice
  if (v.focusKeywordSetByUser && v.focusKeyword.trim()) out.focusKeyword = v.focusKeyword;
  return out;
}
