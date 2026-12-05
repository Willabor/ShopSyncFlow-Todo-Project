#!/usr/bin/env node
/**
 * READ-ONLY check for #4 (API version pin). For a few products, asks Shopify
 * the same things the app reads, once per API version, and reports:
 *   - which version Shopify actually served (X-Shopify-API-Version header)
 *   - GraphQL errors / deprecation problems per version
 *   - every field that differs between versions
 * It WRITES NOTHING: REST calls are GET only, and GraphQL documents must be
 * `query` (anything else is refused in code). No database access.
 *
 * Usage (inside the app container, which has the env vars):
 *   node server/scripts/api-version-read-check.mjs --product 15503961456872 [--product …]
 *        [--versions 2024-01,2026-01,2026-10] > version-check.json
 * Env: SHOPIFY_STORE_URL, SHOPIFY_ACCESS_TOKEN
 */
import { pathToFileURL } from "node:url";

// The product fields the import service reads. Copied from
// shopify-import.service.ts fetchProductBatch; a unit test keeps them equal.
export const PRODUCT_NODE_FIELDS = `
id
title
description
descriptionHtml
vendor
productType
category {
  id
  name
  fullName
}
handle
status
tags
createdAt
updatedAt
publishedAt
options {
  id
  name
  position
  values
}
variants(first: 100) {
  edges {
    node {
      id
      title
      sku
      barcode
      price
      compareAtPrice
      inventoryQuantity
      selectedOptions {
        name
        value
      }
      inventoryItem {
        id
        unitCost {
          amount
        }
        measurement {
          weight {
            value
            unit
          }
        }
      }
      image {
        url
      }
    }
  }
}
images(first: 10) {
  edges {
    node {
      url
      altText
    }
  }
}
metafields(first: 50) {
  edges {
    node {
      namespace
      key
      value
      type
    }
  }
}
collections(first: 250) {
  edges {
    node {
      id
      title
      handle
      description
      ruleSet {
        appliedDisjunctively
        rules {
          column
          relation
          condition
        }
      }
    }
  }
}
`;

// Fields the publish service reads from REST product responses
export const REST_PRODUCT_FIELDS = ["id", "admin_graphql_api_id", "handle", "title", "status", "vendor", "product_type", "tags"];
export const REST_VARIANT_FIELDS = ["id", "sku", "inventory_item_id", "option1", "option2", "option3", "price", "compare_at_price", "barcode", "weight", "weight_unit"];
export const REST_IMAGE_FIELDS = ["id", "src", "alt", "variant_ids"];

/** Guard: only read-only GraphQL documents may be sent. */
export function assertQueryOnly(document) {
  const body = document.replace(/#[^\n]*/g, "").trim();
  if (!/^query\b/.test(body) || /\bmutation\b/i.test(body)) {
    throw new Error("Refusing to send a non-query GraphQL document (read-only check)");
  }
}

/** Paths where two JSON values differ: ["variants[0].sku: "a" → "b"", …] */
export function diffJson(a, b, path = "") {
  if (Object.is(a, b)) return [];
  const ta = Array.isArray(a) ? "array" : typeof a;
  const tb = Array.isArray(b) ? "array" : typeof b;
  if (ta !== tb || ta !== "object" && ta !== "array" || a === null || b === null) {
    return [`${path || "(root)"}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`];
  }
  const keys = ta === "array"
    ? Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i)
    : Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
  return keys.flatMap((k) => diffJson(a[k], b[k], ta === "array" ? `${path}[${k}]` : path ? `${path}.${k}` : String(k)));
}

/**
 * A diff between two empty reads is "0 diffs" too, so each read must prove it
 * returned real data: REST 200, a product on both APIs, and the counts.
 */
export function readSanity(read) {
  const counts = {
    restStatus: read.restStatus,
    restVariants: read.rest?.variants?.length ?? 0,
    restImages: read.rest?.images?.length ?? 0,
    graphqlVariants: read.graphql?.variants?.edges?.length ?? read.graphql?.variants?.nodes?.length ?? 0,
    graphqlImages: read.graphql?.images?.edges?.length ?? read.graphql?.images?.nodes?.length ?? 0,
  };
  const problems = [];
  if (read.restStatus !== 200) problems.push(`REST status ${read.restStatus}`);
  if (!read.rest) problems.push("REST returned no product");
  if (!read.graphql) problems.push("GraphQL returned no product");
  if (counts.restVariants === 0) problems.push("REST returned 0 variants");
  if (counts.graphqlVariants === 0) problems.push("GraphQL returned 0 variants");
  if (read.graphqlErrors?.length) problems.push(`${read.graphqlErrors.length} GraphQL error(s)`);
  return { ...counts, problems };
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj?.[k] ?? null]));

function storeBase() {
  return `https://${process.env.SHOPIFY_STORE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
}

async function call(version, path, init) {
  const res = await fetch(`${storeBase()}/admin/api/${version}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": process.env.SHOPIFY_ACCESS_TOKEN },
  });
  const served = res.headers.get("x-shopify-api-version");
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, served, json, text: json ? undefined : text.slice(0, 300) };
}

const restGet = (version, path) => call(version, path, { method: "GET" });
function gql(version, document, variables) {
  assertQueryOnly(document);
  return call(version, "/graphql.json", { method: "POST", body: JSON.stringify({ query: document, variables }) });
}

async function readProduct(version, numericId) {
  const gid = `gid://shopify/Product/${numericId}`;
  const rest = await restGet(version, `/products/${numericId}.json`);
  const p = rest.json?.product;
  const restView = p ? {
    ...pick(p, REST_PRODUCT_FIELDS),
    variants: (p.variants || []).map((v) => pick(v, REST_VARIANT_FIELDS)),
    images: (p.images || []).map((i) => pick(i, REST_IMAGE_FIELDS)),
  } : null;

  const node = await gql(version, `query ReadProduct($id: ID!) { product(id: $id) {${PRODUCT_NODE_FIELDS}} }`, { id: gid });
  const owner = await gql(version, `query ListingOwner($id: ID!) { product(id: $id) { metafield(namespace: "custom", key: "listing_owner") { value } } }`, { id: gid });
  const firstSku = restView?.variants?.find((v) => v.sku)?.sku;
  const sku = firstSku
    ? await gql(version, `query DuplicateSku($q: String!) { productVariants(first: 50, query: $q) { nodes { sku product { id } } pageInfo { hasNextPage } } }`,
        { q: `sku:"${firstSku.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` })
    : null;

  return {
    served: { rest: rest.served, graphql: node.served },
    restStatus: rest.status,
    rest: restView,
    graphqlErrors: [node, owner, sku].filter(Boolean).flatMap((r) => r.json?.errors ?? (r.status >= 400 ? [{ status: r.status, text: r.text }] : [])),
    graphql: node.json?.data?.product ?? null,
    owner: owner.json?.data?.product?.metafield?.value ?? null,
    skuSearch: sku ? { sku: firstSku, hits: sku.json?.data?.productVariants?.nodes?.length ?? null } : null,
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => /apply|write|fix|delete/i.test(a))) throw new Error("This script only reads.");
  const products = args.flatMap((a, i) => (a === "--product" ? [args[i + 1]] : [])).filter(Boolean);
  const versions = (args.includes("--versions") ? args[args.indexOf("--versions") + 1] : "2024-01,2026-01,2026-10").split(",").map((v) => v.trim());
  for (const v of ["SHOPIFY_STORE_URL", "SHOPIFY_ACCESS_TOKEN"]) if (!process.env[v]) throw new Error(`Missing env ${v}`);
  if (products.length === 0) throw new Error("Give at least one --product <numeric id>");

  const report = { generatedAt: new Date().toISOString(), readOnly: true, versions, products: [] };
  for (const id of products) {
    const byVersion = {};
    for (const v of versions) {
      process.stderr.write(`product ${id} on ${v}…\n`);
      byVersion[v] = await readProduct(v, id);
    }
    const base = versions[0];
    const diffs = {};
    for (const v of versions.slice(1)) {
      diffs[`${base} → ${v}`] = {
        rest: diffJson(byVersion[base].rest, byVersion[v].rest),
        graphql: diffJson(byVersion[base].graphql, byVersion[v].graphql),
        owner: diffJson(byVersion[base].owner, byVersion[v].owner),
        skuSearch: diffJson(byVersion[base].skuSearch, byVersion[v].skuSearch),
      };
    }
    const sanity = Object.fromEntries(versions.map((v) => [v, readSanity(byVersion[v])]));
    report.products.push({
      id,
      ok: Object.values(sanity).every((x) => x.problems.length === 0),
      sanity,
      served: Object.fromEntries(versions.map((v) => [v, byVersion[v].served])),
      errors: Object.fromEntries(versions.map((v) => [v, byVersion[v].graphqlErrors])),
      diffs,
    });
  }
  report.ok = report.products.every((p) => p.ok);
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (!report.ok) {
    process.stderr.write("FAILED: at least one version did not return real data (see sanity); '0 diffs' means nothing here.\n");
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((err) => { process.stderr.write(`ERROR: ${err.message}\n`); process.exit(1); });
}
