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
