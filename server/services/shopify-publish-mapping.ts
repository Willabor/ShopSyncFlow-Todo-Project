/**
 * Pure mapping helpers for the Shopify publish path.
 *
 * Kept separate from shopify-publish.service.ts because importing that module
 * constructs the service, which requires live Shopify credentials. Everything
 * here is side-effect free so it can be unit-tested.
 */

/**
 * Shopify's SEO input for productUpdate (GraphQL `SEOInput`).
 *
 * Shopify reads a product's search-engine title/description from its `seo`
 * field (stored as the `global.title_tag` / `global.description_tag`
 * metafields). Metafields in any other namespace — e.g. `seo.title_tag` — are
 * plain custom metafields and have no SEO effect.
 */
export interface ShopifySeoInput {
  title?: string;
  description?: string;
}

/**
 * Build the GraphQL `seo` input from a product's local meta fields.
 * Returns null when there is nothing to send (blank values are not sent, so an
 * empty local field never clears an SEO value already set on Shopify).
 */
export function buildSeoInput(product: {
  metaTitle?: string | null;
  metaDescription?: string | null;
}): ShopifySeoInput | null {
  const seo: ShopifySeoInput = {};
  const title = product.metaTitle?.trim();
  const description = product.metaDescription?.trim();
  if (title) seo.title = title;
  if (description) seo.description = description;
  return Object.keys(seo).length > 0 ? seo : null;
}

/**
 * SEO decision "B" (Speedy/Willabor, 2026-12-05): Shopify wins, per field.
 * A field is written only when it is empty on Shopify; a live value (often
 * hand-edited) is never replaced. `live` is the product's current `seo` read
 * just before the update.
 */
export function decideSeoWrite(
  local: ShopifySeoInput | null,
  live: { title?: string | null; description?: string | null },
): ShopifySeoInput | null {
  if (!local) return null;
  const isEmpty = (v: string | null | undefined) => !v || v.trim() === "";
  const out: ShopifySeoInput = {};
  if (local.title && isEmpty(live.title)) out.title = local.title;
  if (local.description && isEmpty(live.description)) out.description = local.description;
  return Object.keys(out).length > 0 ? out : null;
}

export type ShopifyRestWeightUnit = "lb" | "oz" | "g" | "kg";

const WEIGHT_UNIT_ALIASES: Record<string, ShopifyRestWeightUnit> = {
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  oz: "oz", ounce: "oz", ounces: "oz",
  g: "g", gram: "g", grams: "g",
  kg: "kg", kilogram: "kg", kilograms: "kg",
};

/**
 * Map a stored weight unit to the Shopify REST unit.
 *
 * The database stores "lb" / "oz" / "g" / "kg" (the QB import, weight rules and
 * the editor all write those). The old converter only knew the GraphQL enum
 * names (POUNDS, OUNCES…) and fell back to "lb", so every oz/g/kg weight was
 * published as pounds with the number unchanged (#3).
 *
 * Unknown units return undefined (caller must not send a weight) instead of
 * silently becoming pounds.
 */
export function toShopifyWeightUnit(unit: string | null | undefined): ShopifyRestWeightUnit | undefined {
  if (!unit) return undefined;
  return WEIGHT_UNIT_ALIASES[unit.trim().toLowerCase()];
}

/**
 * Weight fields for a Shopify REST variant payload.
 * - invalid / negative / missing weight → nothing
 * - weight without a unit → weight only (Shopify uses the store default unit, as before)
 * - weight with an unknown unit → nothing, so a wrong unit is never published
 */
export function buildVariantWeight(
  weight: string | null | undefined,
  unit: string | null | undefined
): { weight?: number; weight_unit?: ShopifyRestWeightUnit } {
  if (weight == null || weight === "") return {};
  const parsed = parseFloat(weight);
  if (isNaN(parsed) || parsed < 0) return {};
  if (!unit) return { weight: parsed };
  const mapped = toShopifyWeightUnit(unit);
  if (!mapped) return {};
  return { weight: parsed, weight_unit: mapped };
}

/** Numeric Shopify id from a REST id or a GraphQL gid ("gid://shopify/ProductVariant/123" → "123"). */
export function numericShopifyId(id: string | number | null | undefined): string | null {
  if (id === null || id === undefined || id === "") return null;
  const s = String(id);
  return s.includes("/") ? s.split("/").pop() || null : s;
}

/**
 * Shopify variants returned by a product update that did not exist on Shopify
 * before it (#5). Stock belongs to QB/NexusSync once a variant is live, so the
 * app sets inventory only for these new variants and never overwrites the
 * quantity of an existing one.
 *
 * `knownVariantIds` are the local variants' stored Shopify ids from BEFORE the
 * update (REST ids or gids).
 */
export function newShopifyVariants<T extends { id: number | string }>(
  knownVariantIds: Iterable<string | number | null | undefined>,
  returned: readonly T[]
): T[] {
  const known = new Set<string>();
  for (const id of knownVariantIds) {
    const n = numericShopifyId(id);
    if (n) known.add(n);
  }
  return returned.filter((v) => !known.has(numericShopifyId(v.id) as string));
}

/** Value of `custom.listing_owner` that marks a product as ShopSyncFlow's listing. */
export const APP_LISTING_OWNER = "shopsyncflow";

export type ListingOwnerDecision =
  | { allowed: true; stampOwner: boolean }
  | { allowed: false; reason: string };

/**
 * May the app update an EXISTING Shopify product, given its live
 * `custom.listing_owner` value (#6)? Each product has one listing-content
 * owner (ShopSyncFlow, Monalisa, or a person's own listings).
 *
 * - owner is ShopSyncFlow → update, keep the marker
 * - owner not set (back-catalog / imported products) → update, but do NOT
 *   claim ownership by stamping the marker
 * - any other owner → refuse; the caller must not write anything
 */
export function decideListingOwner(liveOwner: string | null | undefined): ListingOwnerDecision {
  const owner = (liveOwner ?? "").trim();
  if (!owner) return { allowed: true, stampOwner: false };
  if (owner.toLowerCase() === APP_LISTING_OWNER) return { allowed: true, stampOwner: true };
  return {
    allowed: false,
    reason: `Not updated: on Shopify this product's listing owner is "${owner}" (custom.listing_owner). ShopSyncFlow only updates products it owns or that have no owner set.`,
  };
}

/**
 * Shopify search query for one exact SKU (#12). The value is quoted, with
 * backslashes and quotes escaped, so SKUs with spaces, dashes or colons are
 * searched as one value.
 */
export function skuSearchQuery(sku: string): string {
  const escaped = sku.trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `sku:"${escaped}"`;
}

/**
 * Shopify's search can return near matches (e.g. "112620" for "112620-1").
 * Keep only a variant whose SKU is exactly the one asked for (trimmed,
 * case-insensitive, as Shopify treats SKUs).
 */
export function findExactSku<T extends { sku: string | null }>(nodes: readonly T[], sku: string): T | null {
  const want = sku.trim().toLowerCase();
  return nodes.find((n) => (n.sku ?? "").trim().toLowerCase() === want) ?? null;
}
