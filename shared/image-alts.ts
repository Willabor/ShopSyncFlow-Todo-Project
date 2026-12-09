/**
 * Per-image alt text, stored on the product as `metadata.imageAlts`
 * ({ [imageUrl]: altText }). Kept in the existing metadata jsonb column so no
 * schema change is needed. Used by Product Edit (load/save) and the Shopify
 * publish path (each image gets its own alt; the title is only a fallback).
 */

/** Shopify's limit for image alt text. */
export const MAX_IMAGE_ALT_LENGTH = 512;

export type ImageAlts = Record<string, string>;

/** Read the alt map from product metadata, ignoring anything malformed. */
export function readImageAlts(metadata: unknown): ImageAlts {
  if (!metadata || typeof metadata !== "object") return {};
  const raw = (metadata as Record<string, unknown>).imageAlts;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: ImageAlts = {};
  for (const [url, alt] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof alt === "string" && alt.trim()) out[url] = alt.trim();
  }
  return out;
}

/**
 * Prepare the alt map for saving: keep only images the product still has,
 * trim, cap at Shopify's limit, drop empty entries.
 */
export function cleanImageAlts(alts: ImageAlts, images: readonly string[]): ImageAlts {
  const keep = new Set(images);
  const out: ImageAlts = {};
  for (const [url, alt] of Object.entries(alts)) {
    if (!keep.has(url)) continue;
    const text = (alt ?? "").trim().slice(0, MAX_IMAGE_ALT_LENGTH);
    if (text) out[url] = text;
  }
  return out;
}

/** Alt text for one image: its own alt if set, otherwise the fallback (product title). */
export function altForImage(url: string, alts: ImageAlts, fallback: string): string {
  return (alts[url] || fallback || "").slice(0, MAX_IMAGE_ALT_LENGTH);
}

/**
 * Alt text after a Sync from Shopify (Speedy follow-up 3, 2026-12-09). Sync
 * fetched each image's altText but kept only the URL, so a Publish after a Sync
 * sent the title as every alt and wiped alt text set on Shopify.
 * Now: for each image the product has after the Sync, Shopify's alt wins when it
 * has one; an image with no alt on Shopify keeps a saved alt for the same URL;
 * alts for images that are gone are dropped.
 */
export function imageAltsAfterSync(
  savedMetadata: unknown,
  shopifyImages: ReadonlyArray<{ url: string; altText?: string | null }>,
): ImageAlts {
  const saved = readImageAlts(savedMetadata);
  const out: ImageAlts = {};
  for (const img of shopifyImages) {
    const fromShopify = (img.altText ?? "").trim().slice(0, MAX_IMAGE_ALT_LENGTH);
    const alt = fromShopify || saved[img.url];
    if (alt) out[img.url] = alt;
  }
  return out;
}

/** Same alt map, ignoring key order. */
export function sameImageAlts(a: ImageAlts, b: ImageAlts): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
}
