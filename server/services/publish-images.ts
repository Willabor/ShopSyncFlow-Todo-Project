/**
 * Images on a Shopify product update (Speedy next-branch item, 2026-12-09).
 *
 * Before: every image went as {src} with no id, so Shopify made new images,
 * dropped the old ones (new ids, new Files), and variant images were re-linked
 * by POSITION - one failed src would shift every link after it.
 * Now: an image Shopify already has (same URL, query ignored) goes as {id, alt},
 * so Shopify keeps it, its id and every variant link to it. Only new images go
 * by src/attachment. Variant links are matched by URL; a new upload is matched
 * by position only when Shopify returned exactly what we sent.
 */

export type ImageInput = { id?: number; src?: string; attachment?: string; alt?: string };
export type ImageEntry = { url: string; input: ImageInput };
export type LiveImage = { id: number; src: string; position?: number };

/** URL without scheme and query, lower-case host: the same Shopify image under ?v= changes. */
export function imageKey(url: string): string {
  const noQuery = url.split("#")[0].split("?")[0].trim();
  const m = noQuery.match(/^(?:https?:)?\/\/([^/]+)(.*)$/i);
  return m ? `${m[1].toLowerCase()}${m[2]}` : noQuery;
}

/**
 * Images we send: existing ones by id (alt updated), new ones as built.
 * Match order (R1): our stored url -> id map first (an upload or a brand URL never
 * equals Shopify's CDN src), then the URL itself.
 */
export function imagesForUpdate(
  entries: ImageEntry[],
  live: LiveImage[],
  idByUrl: Record<string, number> = {},
): { images: ImageInput[]; keptIds: Map<string, number>; sent: ImageEntry[] } {
  const liveByKey = new Map(live.map((img) => [imageKey(img.src), img.id]));
  const liveIds = new Set(live.map((img) => img.id));
  const keptIds = new Map<string, number>();
  const images: ImageInput[] = [];
  const sent: ImageEntry[] = [];
  for (const entry of entries) {
    const { url, input } = entry;
    const mapped = idByUrl[url];
    const id = mapped !== undefined && liveIds.has(mapped) ? mapped : liveByKey.get(imageKey(url));
    if (id === undefined) {
      // nothing to upload (an id-only entry whose image is gone from Shopify): skip it
      if (input.src === undefined && input.attachment === undefined) continue;
      images.push(input);
    } else {
      keptIds.set(url, id);
      images.push(input.alt !== undefined ? { id, alt: input.alt } : { id });
    }
    sent.push(entry);
  }
  return { images, keptIds, sent };
}

/**
 * Our image URL -> Shopify image id, after the PUT/POST.
 * 1. an image sent by id keeps that id (if Shopify still returns it);
 * 2. a response image with the same URL;
 * 3. new uploads by position, ONLY when Shopify returned as many images as we sent.
 * Unmatched URLs are listed, never guessed.
 */
export function imageIdsByUrl(
  sent: ImageEntry[],
  keptIds: Map<string, number>,
  response: LiveImage[],
): { ids: Map<string, number>; unmatched: string[] } {
  const ordered = [...response].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const responseIds = new Set(ordered.map((r) => r.id));
  const responseByKey = new Map(ordered.map((r) => [imageKey(r.src), r.id]));
  const countsMatch = ordered.length === sent.length;
  const ids = new Map<string, number>();
  const unmatched: string[] = [];
  sent.forEach(({ url }, i) => {
    const kept = keptIds.get(url);
    if (kept !== undefined && responseIds.has(kept)) return void ids.set(url, kept);
    const byUrl = responseByKey.get(imageKey(url));
    if (byUrl !== undefined) return void ids.set(url, byUrl);
    if (countsMatch) return void ids.set(url, ordered[i].id);
    unmatched.push(url);
  });
  return { ids, unmatched };
}

/* ------------------------------------------------------------------------- *
 * Images on Shopify that are not in our list (ChatDev rule, Speedy decision,
 * 2026-12-09, #27630-#27638). metadata.shopifyImageIds = the Shopify image ids
 * that were IN OUR LIST when we last synced or wrote images. On update, a live
 * image not in our list is:
 *   - in that set      -> we removed it on purpose -> dropped;
 *   - not in that set  -> added on Shopify by hand  -> kept by id + warning;
 *   - no set stored     -> unknown -> NO images field at all + warning (B).
 * ------------------------------------------------------------------------- */

export const IMAGES_NOT_UPDATED_NO_SYNC =
  "Images were NOT updated: this product has no Sync record yet. Click \"Sync from Shopify\" on this page, then Update again. Everything else was updated.";
export const imagesKeptWarning = (n: number) =>
  `${n} image(s) added on Shopify were kept (they are not in this product's list). Click "Sync from Shopify" to bring them in.`;

/** "gid://shopify/ProductImage/123" or 123 -> 123; anything else -> null. */
export function numericImageId(id: unknown): number | null {
  const n = typeof id === "number" ? id : Number(String(id ?? "").split("/").pop());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** metadata.shopifyImageIds; null when never stored. */
export function readShopifyImageIds(metadata: unknown): number[] | null {
  const raw = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).shopifyImageIds : undefined;
  if (!Array.isArray(raw)) return null;
  return raw.map(numericImageId).filter((n): n is number => n !== null);
}

/** metadata.shopifyImageIdByUrl (our image URL -> Shopify image id); {} when never stored. */
export function readShopifyImageIdByUrl(metadata: unknown): Record<string, number> {
  const raw = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).shopifyImageIdByUrl : undefined;
  const out: Record<string, number> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [url, id] of Object.entries(raw as Record<string, unknown>)) {
      const n = numericImageId(id);
      if (n !== null) out[url] = n;
    }
  }
  return out;
}

/** A URL Shopify itself serves (so it can match a live src); uploads and brand URLs are not. */
export function isShopifyCdnUrl(url: string): boolean {
  return /^(?:https?:)?\/\/(?:cdn\.shopify\.com|[^/]+\.myshopify\.com\/cdn)\//i.test(url.trim());
}

/** Ids of the live images whose URL is in our list (what the backfill and Sync store). */
export function idsInOurList(ourUrls: string[], live: LiveImage[]): number[] {
  const ours = new Set(ourUrls.map(imageKey));
  return live.filter((img) => ours.has(imageKey(img.src))).map((img) => img.id);
}

export type UpdateImagePlan =
  | { send: false; reason: "no-sync-record" }
  | { send: true; images: ImageInput[]; keptIds: Map<string, number>; mapEntries: ImageEntry[]; keptOnShopify: number; droppedByUs: number };

export function planUpdateImages(
  entries: ImageEntry[],
  live: LiveImage[],
  storedIds: number[] | null,
  idByUrl: Record<string, number> = {},
): UpdateImagePlan {
  const { images, keptIds, sent } = imagesForUpdate(entries, live, idByUrl);
  const usedIds = new Set(keptIds.values());
  const extras = live.filter((img) => !usedIds.has(img.id));
  if (extras.length > 0 && storedIds === null) return { send: false, reason: "no-sync-record" };
  const stored = new Set(storedIds ?? []);
  const keep = extras.filter((img) => !stored.has(img.id));
  const mapEntries: ImageEntry[] = [...sent];
  const keptMap = new Map(keptIds);
  for (const img of keep) {
    images.push({ id: img.id });
    mapEntries.push({ url: img.src, input: { id: img.id } });
    keptMap.set(img.src, img.id);
  }
  return { send: true, images, keptIds: keptMap, mapEntries, keptOnShopify: keep.length, droppedByUs: extras.length - keep.length };
}
