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

/** Images we send: existing ones by id (alt updated), new ones as built. */
export function imagesForUpdate(entries: ImageEntry[], live: LiveImage[]): { images: ImageInput[]; keptIds: Map<string, number> } {
  const liveByKey = new Map(live.map((img) => [imageKey(img.src), img.id]));
  const keptIds = new Map<string, number>();
  const images = entries.map(({ url, input }) => {
    const id = liveByKey.get(imageKey(url));
    if (id === undefined) return input;
    keptIds.set(url, id);
    return input.alt !== undefined ? { id, alt: input.alt } : { id };
  });
  return { images, keptIds };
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
