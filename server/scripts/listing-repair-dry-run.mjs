#!/usr/bin/env node
/**
 * DRY RUN — lists already-published products that need repair after fixes
 * #1 (SEO title/description written to the wrong metafield namespace) and
 * #3 (oz/g/kg variant weights published as lb). It WRITES NOTHING:
 *   - the database connection is forced read-only (default_transaction_read_only=on,
 *     checked before any query, and every query runs inside BEGIN READ ONLY … ROLLBACK)
 *   - Shopify is only called with GraphQL `query` operations; any other
 *     operation is refused in code
 *   - there is no apply mode
 *
 * Usage (inside the app container, which has the env vars):
 *   node server/scripts/listing-repair-dry-run.mjs [--tenant <id>] [--limit N] > repair-plan.json
 * Env: DATABASE_URL, SHOPIFY_STORE_URL, SHOPIFY_ACCESS_TOKEN
 *
 * Output (stdout): JSON { generatedAt, seo: { checked, needsRepair, items[] },
 * weight: { checked, needsRepair, items[] } }. Progress goes to stderr.
 */
import { pathToFileURL } from "node:url";
// The app's own SEO gate (one source of truth). Node 22 runs this .ts file
// directly (type stripping); it is plain, erasable TypeScript.
import { gateSeoWrite } from "../../shared/seo-gate.ts";

const DEFAULT_TENANT = "00000000-0000-0000-0000-000000000001";
const API_VERSION = "2024-01"; // same as the app; Shopify serves the oldest supported version
const BATCH = 50;

// ---------- pure helpers (unit-tested) ----------

const UNIT_TO_GQL = { lb: "POUNDS", oz: "OUNCES", g: "GRAMS", kg: "KILOGRAMS" };

/**
 * What the SEO repair would write for one product, or null if nothing.
 * Decision B (same rule as decideSeoWrite in the app): a field is written only
 * when it is EMPTY on Shopify; a live value is never replaced. Then the app's
 * SEO gate: a value that breaks a rule is not written; it is listed under
 * `skipped` with the same rule codes the app logs ([SeoGate] lines).
 */
export function planSeoRepair(local, live, ctx = { productId: "?" }) {
  const want = {};
  const title = (local.metaTitle || "").trim();
  const description = (local.metaDescription || "").trim();
  if (title && !(live?.seo?.title || "").trim()) want.title = title;
  if (description && !(live?.seo?.description || "").trim()) want.description = description;
  if (Object.keys(want).length === 0) return null;
  const skipped = [];
  const gated = gateSeoWrite(want, ctx, (line) => {
    const m = /field=(\w+) rule=(.*)$/.exec(line);
    skipped.push({ field: m?.[1], rules: m?.[2] });
  });
  return {
    wouldWrite: gated ? { seo: gated } : null,
    skipped,
    current: { title: live?.seo?.title ?? null, description: live?.seo?.description ?? null },
    leftoverSeoMetafields: (live?.seoMetafields || []).map((m) => m.key),
  };
}

/** What the weight repair would write for one variant, or null if Shopify already matches. */
export function planWeightRepair(local, live) {
  const unit = UNIT_TO_GQL[(local.weightUnit || "").trim().toLowerCase()];
  const value = parseFloat(local.weight);
  if (!unit || isNaN(value) || value < 0) return null;
  const liveUnit = live?.unit ?? null;
  const liveValue = live?.value ?? null;
  if (liveUnit === unit && liveValue === value) return null;
  return { wouldWrite: { weight: { value, unit } }, current: { value: liveValue, unit: liveUnit } };
}

/** Guard: only read-only GraphQL documents may be sent. */
export function assertQueryOnly(document) {
  const body = document.replace(/#[^\n]*/g, "").trim();
  if (!/^query\b/.test(body) || /\bmutation\b/i.test(body)) {
    throw new Error("Refusing to send a non-query GraphQL document (dry run is read-only)");
  }
}

// ---------- I/O ----------

async function shopifyQuery(document, variables) {
  assertQueryOnly(document);
  const url = `https://${process.env.SHOPIFY_STORE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}/admin/api/${API_VERSION}/graphql.json`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": process.env.SHOPIFY_ACCESS_TOKEN },
    body: JSON.stringify({ query: document, variables }),
  });
  if (!res.ok) throw new Error(`Shopify GraphQL ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(`GraphQL errors: ${JSON.stringify(json.errors).slice(0, 500)}`);
  return json.data;
}

const toGid = (kind, id) => (String(id).startsWith("gid://") ? String(id) : `gid://shopify/${kind}/${id}`);

async function withReadOnlyDb(fn) {
  const { default: pg } = await import("pg");
  let url = process.env.DATABASE_URL;
  url += (url.includes("?") ? "&" : "?") + "options=-c%20default_transaction_read_only%3Don";
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const ro = await client.query("SHOW default_transaction_read_only");
    if (ro.rows[0].default_transaction_read_only !== "on") throw new Error("Database connection is not read-only — aborting");
    await client.query("BEGIN READ ONLY");
    try {
      return await fn((sql, params) => client.query(sql, params).then((r) => r.rows));
    } finally {
      await client.query("ROLLBACK");
    }
  } finally {
    await client.end();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => /apply|write|fix/i.test(a))) throw new Error("This script has no apply mode. It only lists.");
  const tenant = args.includes("--tenant") ? args[args.indexOf("--tenant") + 1] : DEFAULT_TENANT;
  const limit = args.includes("--limit") ? parseInt(args[args.indexOf("--limit") + 1], 10) : null;
  for (const v of ["DATABASE_URL", "SHOPIFY_STORE_URL", "SHOPIFY_ACCESS_TOKEN"]) {
    if (!process.env[v]) throw new Error(`Missing env ${v}`);
  }

  const { seoRows, weightRows } = await withReadOnlyDb(async (q) => ({
    seoRows: await q(
      `select id, title, vendor, description, shopify_product_id, meta_title, meta_description from products
       where tenant_id = $1 and shopify_product_id is not null
         and (coalesce(trim(meta_title), '') <> '' or coalesce(trim(meta_description), '') <> '')
       order by updated_at desc ${limit ? `limit ${limit}` : ""}`, [tenant]),
    weightRows: await q(
      `select v.id, v.sku, v.weight, v.weight_unit, v.shopify_variant_id, p.title, p.shopify_product_id
       from product_variants v join products p on p.id = v.product_id
       where p.tenant_id = $1 and v.shopify_variant_id is not null
         and lower(coalesce(v.weight_unit, '')) in ('oz', 'g', 'kg') and v.weight is not null
       order by p.updated_at desc ${limit ? `limit ${limit}` : ""}`, [tenant]),
  }));
  process.stderr.write(`DB: ${seoRows.length} published products with local SEO, ${weightRows.length} published oz/g/kg variants\n`);

  const seoItems = [];
  for (let i = 0; i < seoRows.length; i += BATCH) {
    const batch = seoRows.slice(i, i + BATCH);
    const data = await shopifyQuery(
      `query SeoCheck($ids: [ID!]!) {
        nodes(ids: $ids) { ... on Product { id seo { title description } metafields(namespace: "seo", first: 5) { nodes { key } } } }
      }`, { ids: batch.map((r) => toGid("Product", r.shopify_product_id)) });
    batch.forEach((row, j) => {
      const node = data.nodes[j];
      if (!node) { seoItems.push({ productId: row.id, shopifyProductId: row.shopify_product_id, title: row.title, missingOnShopify: true }); return; }
      const plan = planSeoRepair(
        { metaTitle: row.meta_title, metaDescription: row.meta_description },
        { seo: node.seo, seoMetafields: node.metafields?.nodes || [] },
        { productId: row.id, title: row.title, vendor: row.vendor, description: row.description });
      if (plan) seoItems.push({ productId: row.id, shopifyProductId: node.id, title: row.title, ...plan });
    });
    process.stderr.write(`SEO checked ${Math.min(i + BATCH, seoRows.length)}/${seoRows.length}\n`);
  }

  const weightItems = [];
  for (let i = 0; i < weightRows.length; i += BATCH) {
    const batch = weightRows.slice(i, i + BATCH);
    const data = await shopifyQuery(
      `query WeightCheck($ids: [ID!]!) {
        nodes(ids: $ids) { ... on ProductVariant { id inventoryItem { measurement { weight { unit value } } } } }
      }`, { ids: batch.map((r) => toGid("ProductVariant", r.shopify_variant_id)) });
    batch.forEach((row, j) => {
      const node = data.nodes[j];
      if (!node) { weightItems.push({ variantId: row.id, sku: row.sku, title: row.title, missingOnShopify: true }); return; }
      const plan = planWeightRepair({ weight: row.weight, weightUnit: row.weight_unit }, node.inventoryItem?.measurement?.weight);
      if (plan) weightItems.push({ variantId: row.id, sku: row.sku, shopifyVariantId: node.id, title: row.title, ...plan });
    });
    process.stderr.write(`Weights checked ${Math.min(i + BATCH, weightRows.length)}/${weightRows.length}\n`);
  }

  process.stdout.write(JSON.stringify({
    generatedAt: new Date().toISOString(),
    dryRun: true,
    seo: {
      checked: seoRows.length,
      needsRepair: seoItems.filter((x) => x.wouldWrite).length,
      skippedByGate: seoItems.reduce((n, x) => n + (x.skipped?.length ?? 0), 0),
      items: seoItems,
    },
    weight: { checked: weightRows.length, needsRepair: weightItems.length, items: weightItems },
  }, null, 2) + "\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((err) => { process.stderr.write(`ERROR: ${err.message}\n`); process.exit(1); });
}
