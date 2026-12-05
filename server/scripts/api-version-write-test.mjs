#!/usr/bin/env node
/**
 * #4 live WRITE test: does the app's write path work on the pinned API version?
 *
 * RUNS ONLY AFTER WILLABOR'S YES (relayed by Speedy) and ChatDev's review.
 * Without --confirm-write it only prints the plan and touches nothing.
 *
 * One throwaway product, never a real listing:
 *   title  "ZZ TEST ShopSyncFlow API check - do not use"
 *   handle "zz-test-shopsyncflow-api-check", vendor "TEST", status DRAFT
 *   no sales-channel publication, no inventory tracking or stock, no collections,
 *   no metafields, no SKU (so no app such as NexusSync can match or create an item).
 *
 * Steps (the same calls the app makes):
 *   0. preflight: refuse if a product with the test handle already exists
 *   1. create   REST POST /products.json (as the publish service creates)
 *   2. update   GraphQL productUpdate(product: ProductUpdateInput) — the #4 change —
 *               sets seo title/description and descriptionHtml once
 *   3. read     GraphQL + REST read back, compared field by field
 *   4. archive  productUpdate(product: { id, status: ARCHIVED }), then read the status
 * If anything fails after step 1, it still tries step 4, and always prints the id.
 *
 * Usage (inside the app container):
 *   node server/scripts/api-version-write-test.mjs                  # plan only
 *   node server/scripts/api-version-write-test.mjs --confirm-write  # live
 * Env: SHOPIFY_STORE_URL, SHOPIFY_ACCESS_TOKEN, optional SHOPIFY_API_VERSION.
 * Exit 0 = every check passed; 1 = a check failed; 2 = refused/aborted.
 */
import { pathToFileURL } from "node:url";

export const TEST_PRODUCT = Object.freeze({
  title: "ZZ TEST ShopSyncFlow API check - do not use",
  handle: "zz-test-shopsyncflow-api-check",
  vendor: "TEST",
});

// Same rule as server/shopify-api-version.ts
export function resolveVersion(raw) {
  const v = raw?.trim();
  return v && /^\d{4}-(01|04|07|10)$/.test(v) ? v : "2026-01";
}

/** REST body for step 1: draft, unpublished, untracked, no stock, no metafields. */
export function createBody() {
  return {
    product: {
      title: TEST_PRODUCT.title,
      handle: TEST_PRODUCT.handle,
      vendor: TEST_PRODUCT.vendor,
      product_type: "TEST",
      status: "draft",
      published: false,
      tags: "zz-test",
      body_html: "<p>Automated API version check. Do not use.</p>",
      // No SKU: an unknown SKU must not reach NexusSync/QB as a new item
      variants: [{ option1: "Default Title", price: "0.00", inventory_management: null }],
    },
  };
}

export const UPDATE = Object.freeze({
  seoTitle: "ZZ TEST SEO title - API check",
  seoDescription: "ZZ TEST SEO description written by the ShopSyncFlow API version check.",
  descriptionHtml: "<p>Automated API version check (updated). Do not use.</p>",
});

export const PRODUCT_UPDATE_MUTATION = `mutation productUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id status }
    userErrors { field message }
  }
}`;

export const READ_QUERY = `query ReadTest($id: ID!) {
  product(id: $id) {
    id title handle vendor status descriptionHtml
    seo { title description }
    variants(first: 5) { nodes { sku price inventoryItem { tracked } } }
    collections(first: 1) { nodes { id } }
  }
}`;

export const PUBLICATIONS_QUERY = `query TestPublications($id: ID!) {
  product(id: $id) {
    resourcePublicationsCount(onlyPublished: false) { count }
    resourcePublications(first: 20, onlyPublished: false) { nodes { publication { name } } }
  }
}`;

/** Field-by-field check of the read-back after the update. Returns failed checks. */
export function checkReadBack(p) {
  const fails = [];
  const want = (name, got, exp) => { if (got !== exp) fails.push(`${name}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(got)}`); };
  if (!p) return ["product not found on read-back"];
  want("title", p.title, TEST_PRODUCT.title);
  want("handle", p.handle, TEST_PRODUCT.handle);
  want("vendor", p.vendor, TEST_PRODUCT.vendor);
  want("status", p.status, "DRAFT");
  want("seo.title", p.seo?.title, UPDATE.seoTitle);
  want("seo.description", p.seo?.description, UPDATE.seoDescription);
  want("descriptionHtml", p.descriptionHtml, UPDATE.descriptionHtml);
  want("variant count", p.variants?.nodes?.length, 1);
  want("variant sku (empty)", p.variants?.nodes?.[0]?.sku || "", "");
  want("inventory tracked", p.variants?.nodes?.[0]?.inventoryItem?.tracked, false);
  want("collections", p.collections?.nodes?.length, 0);
  return fails;
}

// ---------------- live part ----------------

function client(version) {
  const base = `https://${process.env.SHOPIFY_STORE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}/admin/api/${version}`;
  const headers = { "Content-Type": "application/json", "X-Shopify-Access-Token": process.env.SHOPIFY_ACCESS_TOKEN };
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep text */ }
    return { status: res.status, served: res.headers.get("x-shopify-api-version"), json, text };
  };
  const gql = async (query, variables) => {
    const r = await call("POST", "/graphql.json", { query, variables });
    if (r.status !== 200 || r.json?.errors) throw new Error(`GraphQL ${r.status}: ${JSON.stringify(r.json?.errors ?? r.text).slice(0, 400)}`);
    return r;
  };
  return { call, gql };
}

const log = (...a) => process.stderr.write(a.join(" ") + "\n");

async function live(version) {
  const { call, gql } = client(version);
  const report = { version, served: {}, productId: null, checks: {}, archived: false };

  // 0. preflight
  const pre = await call("GET", `/products.json?handle=${TEST_PRODUCT.handle}&fields=id,handle,status`);
  if (pre.status !== 200) throw Object.assign(new Error(`preflight GET returned ${pre.status}`), { exit: 2 });
  if ((pre.json?.products ?? []).length > 0) {
    throw Object.assign(new Error(`a product with handle ${TEST_PRODUCT.handle} already exists (${pre.json.products.map((p) => p.id).join(", ")}); not creating another`), { exit: 2 });
  }
  report.served.preflight = pre.served;

  // 1. create
  const created = await call("POST", "/products.json", createBody());
  report.served.create = created.served;
  if (created.status !== 201 || !created.json?.product?.admin_graphql_api_id) {
    throw new Error(`create returned ${created.status}: ${created.text.slice(0, 400)}`);
  }
  const gid = created.json.product.admin_graphql_api_id;
  report.productId = gid;
  log(`CREATED test product ${gid} (handle ${created.json.product.handle})`);

  try {
    report.checks.createdHandle = created.json.product.handle === TEST_PRODUCT.handle ? "ok" : `got ${created.json.product.handle}`;

    // 2. update once, with the #4 mutation form
    const upd = await gql(PRODUCT_UPDATE_MUTATION, {
      product: { id: gid, seo: { title: UPDATE.seoTitle, description: UPDATE.seoDescription }, descriptionHtml: UPDATE.descriptionHtml },
    });
    report.served.update = upd.served;
    const ue = upd.json?.data?.productUpdate?.userErrors ?? [];
    report.checks.updateUserErrors = ue.length ? ue : "none";

    // 3. read back
    const read = await gql(READ_QUERY, { id: gid });
    report.served.read = read.served;
    const fails = checkReadBack(read.json?.data?.product);
    report.checks.readBack = fails.length ? fails : "all fields as expected";

    const rest = await call("GET", `/products/${gid.split("/").pop()}.json?fields=id,handle,status,published_at`);
    report.checks.restRead = rest.status === 200 && rest.json?.product?.published_at == null && rest.json?.product?.status === "draft"
      ? "ok (draft, published_at null)" : `unexpected: ${rest.status} ${rest.text.slice(0, 200)}`;

    try {
      const pubs = await gql(PUBLICATIONS_QUERY, { id: gid });
      const n = pubs.json?.data?.product?.resourcePublicationsCount?.count;
      const names = (pubs.json?.data?.product?.resourcePublications?.nodes ?? []).map((x) => x.publication?.name ?? "?");
      report.checks.publications = n === 0 ? "ok (0)" : `on ${n} channel(s): ${names.join(", ") || "names not readable"}`;
    } catch (e) {
      report.checks.publications = `could not read: ${e.message}`;
    }
  } finally {
    // 4. archive, always
    try {
      const arch = await gql(PRODUCT_UPDATE_MUTATION, { product: { id: gid, status: "ARCHIVED" } });
      report.served.archive = arch.served;
      const after = await gql(`query S($id: ID!) { product(id: $id) { status } }`, { id: gid });
      report.archived = after.json?.data?.product?.status === "ARCHIVED";
    } catch (e) {
      report.archiveError = e.message;
    }
    log(report.archived ? `ARCHIVED ${gid}` : `!! NOT ARCHIVED ${gid} — archive it by hand`);
  }
  return report;
}

function passed(report) {
  const c = report.checks;
  return report.archived
    && c.createdHandle === "ok"
    && c.updateUserErrors === "none"
    && c.readBack === "all fields as expected"
    && String(c.restRead).startsWith("ok")
    && c.publications === "ok (0)"
    && Object.values(report.served).every((v) => v === report.version);
}

async function main() {
  const args = process.argv.slice(2);
  const version = resolveVersion(process.env.SHOPIFY_API_VERSION);
  const plan = { version, product: TEST_PRODUCT, create: createBody(), update: UPDATE, then: "read back, then archive" };
  if (!args.includes("--confirm-write")) {
    process.stdout.write(JSON.stringify({ mode: "PLAN ONLY (nothing sent)", ...plan }, null, 2) + "\n");
    log("Plan only. Add --confirm-write to run, and only after Willabor's yes via Speedy.");
    return;
  }
  for (const v of ["SHOPIFY_STORE_URL", "SHOPIFY_ACCESS_TOKEN"]) if (!process.env[v]) throw Object.assign(new Error(`Missing env ${v}`), { exit: 2 });
  const report = await live(version);
  report.pass = passed(report);
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  log(`product id: ${report.productId}`);
  process.exit(report.pass ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((err) => { log(`ERROR: ${err.message}`); process.exit(err.exit ?? 1); });
}
