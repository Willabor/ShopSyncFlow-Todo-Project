/**
 * One-time backfill of metadata.shopifyImageIds (images-by-id rule, 2026-12-09,
 * decided in online-operations/listing-rules #27630-#27641).
 *
 * For each product with a Shopify id, reads its images from Shopify (READ-ONLY,
 * REST products.json?ids=..., 250 per request) and stores ONLY the ids of the
 * live images whose URL is in our products.images list. A picture added on
 * Shopify by hand (not in our list) stays OUT of the set, so the next update
 * keeps it instead of dropping it.
 *
 * Writes nothing but two jsonb keys: shopifyImageIds (the set) and
 * shopifyImageIdByUrl (our URL -> id; R1). No other key or column, no
 * updated_at. A product that already has shopifyImageIds is NEVER touched
 * (a set written by our own update or a Sync wins) - checked again in the
 * UPDATE's WHERE.
 *
 * A product with any image that is not a Shopify CDN URL (an '/uploads/' file
 * or a brand URL) is SKIPPED and counted: its live copy cannot be matched by
 * URL, so guessing would duplicate it. It gets the map on its next image write
 * or Sync (until then an update sends no images field + the Sync hint).
 *
 * Usage (dry run is the default; --tenant is required):
 *   npx tsx server/scripts/backfill-shopify-image-ids.ts --tenant <tenant id>            # dry run
 *   npx tsx server/scripts/backfill-shopify-image-ids.ts --tenant <tenant id> --apply    # writes
 *   [--limit N]
 * Needs DATABASE_URL, SHOPIFY_STORE_URL, SHOPIFY_ACCESS_TOKEN (names only).
 */
import { sql } from "drizzle-orm";
import { db } from "../db";
import { imageKey, isShopifyCdnUrl, readShopifyImageIds, type LiveImage } from "../services/publish-images";

const API_VERSION = "2024-01";
const BATCH = 250;

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const limitAt = args.indexOf("--limit");
const limit = limitAt >= 0 ? parseInt(args[limitAt + 1], 10) : undefined;
const tenantAt = args.indexOf("--tenant");
const tenant = tenantAt >= 0 ? args[tenantAt + 1] : undefined;

type Row = { id: string; shopify_product_id: string; images: string[] | null; metadata: unknown };

const numericProductId = (gid: string) => gid.split("/").pop() || gid;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function readShopifyImages(ids: string[]): Promise<Map<string, LiveImage[]>> {
  const store = (process.env.SHOPIFY_STORE_URL || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const token = process.env.SHOPIFY_ACCESS_TOKEN || process.env.SHOPIFY_ADMIN_API_KEY || "";
  if (!store || !token) throw new Error("SHOPIFY_STORE_URL / SHOPIFY_ACCESS_TOKEN not set");
  const url = `https://${store}/admin/api/${API_VERSION}/products.json?ids=${ids.join(",")}&fields=id,images&limit=${BATCH}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { "X-Shopify-Access-Token": token } }); // GET only
    if (res.status === 429 && attempt < 5) { await sleep(2000 * attempt); continue; }
    if (!res.ok) throw new Error(`Shopify GET ${res.status}`);
    const body = (await res.json()) as { products: Array<{ id: number; images: LiveImage[] }> };
    return new Map(body.products.map((p) => [String(p.id), p.images.map((i) => ({ id: i.id, src: i.src, position: i.position }))]));
  }
}

async function main() {
  if (!tenant) throw new Error("--tenant <tenant id> is required (the store in SHOPIFY_STORE_URL must be that tenant's)");
  console.log(`backfill-shopify-image-ids: tenant ${tenant}, ${apply ? "APPLY (writes shopifyImageIds + shopifyImageIdByUrl only)" : "DRY RUN (no writes)"}`);
  const result = await db.execute(sql`select id, shopify_product_id, images, metadata from products where tenant_id = ${tenant} order by id`);
  let rows = ((result as any).rows ?? result) as Row[];
  if (limit) rows = rows.slice(0, limit);

  const c = {
    products: rows.length, noShopifyId: 0, alreadyHasSet: 0, skippedNonShopifyImage: 0, candidates: 0,
    withImages: 0, withoutImages: 0, notFoundOnShopify: 0, failedBatches: 0, failedProducts: 0,
    imagesMatched: 0, liveNotInOurList: 0, oursNotOnShopify: 0, written: 0, skippedAtWrite: 0,
  };
  const todo: Row[] = [];
  for (const r of rows) {
    if (!r.shopify_product_id) { c.noShopifyId++; continue; }
    if (readShopifyImageIds(r.metadata) !== null) { c.alreadyHasSet++; continue; } // never overwrite
    if ((r.images ?? []).some((u) => !isShopifyCdnUrl(u))) { c.skippedNonShopifyImage++; continue; } // R1: no guessing
    todo.push(r);
  }
  c.candidates = todo.length;

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    let live: Map<string, LiveImage[]>;
    try {
      live = await readShopifyImages(batch.map((r) => numericProductId(r.shopify_product_id)));
    } catch (err) {
      c.failedBatches++; c.failedProducts += batch.length;
      console.warn(`batch ${i / BATCH + 1}: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    for (const r of batch) {
      const images = live.get(numericProductId(r.shopify_product_id));
      if (!images) { c.notFoundOnShopify++; continue; }
      const ours = r.images ?? [];
      if (ours.length > 0) c.withImages++; else c.withoutImages++;
      const liveByKey = new Map(images.map((img) => [imageKey(img.src), img.id]));
      const idByUrl: Record<string, number> = {};
      for (const url of ours) {
        const id = liveByKey.get(imageKey(url));
        if (id !== undefined) idByUrl[url] = id;
      }
      const ids = Array.from(new Set(Object.values(idByUrl)));
      c.imagesMatched += ids.length;
      c.liveNotInOurList += images.length - ids.length;
      c.oursNotOnShopify += ours.length - Object.keys(idByUrl).length;
      if (!apply) continue;
      // only these two keys are added; every other metadata key is left as it is
      const res = await db.execute(sql`
        update products
           set metadata = coalesce(metadata, '{}'::jsonb)
                          || jsonb_build_object('shopifyImageIds', ${JSON.stringify(ids)}::jsonb,
                                                'shopifyImageIdByUrl', ${JSON.stringify(idByUrl)}::jsonb)
         where id = ${r.id}
           and tenant_id = ${tenant}
           and not (coalesce(metadata, '{}'::jsonb) ? 'shopifyImageIds')`);
      const n = (res as any).rowCount ?? 0;
      if (n === 1) c.written++; else c.skippedAtWrite++;
    }
    await sleep(600); // REST: stay under 2 requests/second
  }

  console.table(c);
  if (!apply) console.log("Dry run: nothing written. Re-run with --apply to write.");
  process.exit(c.failedBatches > 0 ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
