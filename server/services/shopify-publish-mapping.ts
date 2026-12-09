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

/**
 * product_type for Shopify: our product type, never the Google / Content Studio
 * category. The category column only as a fallback when no product type is set
 * (Speedy, 2026-12-09: the task-publish path sent category "Jeans").
 */
export function shopifyProductTypeOf(p: { productType?: string | null; category?: string | null }): string {
  return (p.productType ?? "").trim() || (p.category ?? "").trim();
}

/**
 * Tags on UPDATE (Speedy, 2026-12-09). The REST PUT replaces Shopify's whole
 * tag list, and our DB copy can be stale (a tag added in Shopify after the last
 * sync was wiped). Now: Shopify's live tags first, then ours that are missing
 * (case-insensitive, Shopify treats tags that way). Nothing live is dropped -
 * removing a tag on Shopify is done in Shopify, not by an update from here.
 */
export function mergeLiveTags(liveTags: string[], localTags: string | undefined): string | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of [...liveTags, ...(localTags ? localTags.split(",") : [])]) {
    const tag = t.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out.length > 0 ? out.join(", ") : undefined;
}

/**
 * Shopify status on UPDATE (ChatDev F1, Speedy's ruling 2026-12-09).
 * An update sends NO status: Shopify keeps its own (archived, activated in the
 * admin, or a row our DB got wrong). Status changes only on an explicit user
 * action ("Set Active" / "Set Draft" on Product Edit), sent as statusChange.
 */
export type ShopifyStatusChange = "active" | "draft";

export function parseStatusChange(value: unknown): ShopifyStatusChange | undefined {
  return value === "active" || value === "draft" ? value : undefined;
}

/** Our local status after an update: what Shopify answered; unknown -> keep ours. */
export function localStatusAfterUpdate(shopifyStatus: string | undefined | null): "active" | "draft" | "archived" | undefined {
  const s = (shopifyStatus || "").toLowerCase();
  return s === "active" || s === "draft" || s === "archived" ? s : undefined;
}
