/**
 * The ONE place the Shopify Admin API version is set (#4).
 *
 * The app used to ask for "2024-01" (publish + import services) and "2025-01"
 * (collections client). Both are retired; Shopify silently serves the oldest
 * supported version instead (2026-01, checked live 2026-12-05). Pinning a
 * supported version means we choose the version, rather than whatever the
 * fallback is that quarter.
 *
 * Override with SHOPIFY_API_VERSION (format YYYY-01/04/07/10). Each stable
 * version is supported for about 12 months; move it on before it is retired.
 */
const DEFAULT_SHOPIFY_API_VERSION = "2026-01";

export function resolveShopifyApiVersion(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) return DEFAULT_SHOPIFY_API_VERSION;
  if (/^\d{4}-(01|04|07|10)$/.test(value)) return value;
  console.warn(`[Shopify] SHOPIFY_API_VERSION "${value}" is not a valid version (YYYY-01/04/07/10); using ${DEFAULT_SHOPIFY_API_VERSION}`);
  return DEFAULT_SHOPIFY_API_VERSION;
}

export const SHOPIFY_API_VERSION = resolveShopifyApiVersion(process.env.SHOPIFY_API_VERSION);
