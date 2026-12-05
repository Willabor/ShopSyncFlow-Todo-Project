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
