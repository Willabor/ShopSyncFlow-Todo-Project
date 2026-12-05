/**
 * Every SEO write to Shopify must go through the gate (D1 package). The only
 * code that sends `seo` to Shopify is ShopifyPublishService.syncSeoToShopify,
 * which calls decideSeoWrite (B) and then gateSeoWrite. This test fails if any
 * other file in server/, shared/ or scripts/ gains an SEO write: a GraphQL
 * `seo` input, the REST metafields_global_title_tag / _description_tag fields,
 * a global-namespace metafield, or any title_tag / description_tag key.
 * (client/ cannot talk to Shopify; it only calls the app's API.)
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(__dirname, "../..");

/** Places allowed to mention seo, and why. */
const ALLOWED: Record<string, string> = {
  // pure builder of the local values (no I/O); its output goes through the gate
  "server/services/shopify-publish-mapping.ts": "builder",
  // the gate itself (type of its input)
  "shared/seo-gate.ts": "gate",
  // read-only planner; imports the same gate; its `seo:` keys are report output
  "server/scripts/listing-repair-dry-run.mjs": "planner",
  // #4 live test, writes only to the throwaway ZZ TEST product, after approval
  "server/scripts/api-version-write-test.mjs": "throwaway test product",
};
const SERVICE = "server/services/shopify-publish.service.ts";

const WRITE_PATTERNS: RegExp[] = [
  /metafields_global_(?:title|description)_tag/,
  /\b(?:title|description)_tag\b/,
  // Shopify's SEO metafields live in "global"; any title_tag/description_tag key
  // is caught above. (seo.focus_keyword is a custom metafield, not an SEO field.)
  /namespace:\s*["'`]global["'`]/,
  /\bseo\s*:/,               // seo: { ... } in an input / variables object
  /[{,]\s*seo\s*[,}]/,       // shorthand { id, seo }
];

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));
}

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (["node_modules", "__tests__", "dist", "uploads"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** Read with LF line ends (a Windows checkout with autocrlf has CRLF). */
const readLf = (file: string) => readFileSync(file, "utf8").replace(/\r\n?/g, "\n");

export function findSeoWrites(src: string): number[] {
  const lines = stripComments(src.replace(/\r\n?/g, "\n")).split("\n");
  const hits: number[] = [];
  lines.forEach((line, i) => { if (WRITE_PATTERNS.some((re) => re.test(line))) hits.push(i + 1); });
  return hits;
}

/** [start, end] line range of a method body, by brace matching. */
function methodRange(src: string, name: string): [number, number] {
  const start = src.indexOf(`private async ${name}(`);
  expect(start).toBeGreaterThan(-1);
  // the body's opening brace comes after the return type "): Promise<...>"
  const i = src.indexOf("{\n", src.indexOf("Promise<", start));
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && --depth === 0) {
      const line = (k: number) => src.slice(0, k).split("\n").length;
      return [line(start), line(j)];
    }
  }
  throw new Error(`could not find the end of ${name}`);
}

describe("SEO writes to Shopify only go through the gate", () => {
  it("the patterns catch the write forms (positive control)", () => {
    expect(findSeoWrites(`await gql(m, { input: { id, seo } });`)).toEqual([1]);
    expect(findSeoWrites(`const body = { product: { metafields_global_title_tag: t } };`)).toEqual([1]);
    expect(findSeoWrites(`metafields: [{ namespace: "global", key: "title_tag", value: t }]`)).toEqual([1]);
    expect(findSeoWrites(`vars = { product: { id, seo: { title } } }`)).toEqual([1]);
    expect(findSeoWrites(`metafields: [{ namespace: "seo", key: "description_tag", value: d }]`)).toEqual([1]);
    expect(findSeoWrites(`metafields.push({ namespace: "seo", key: "focus_keyword", value: k })`)).toEqual([]);
    expect(findSeoWrites(`// seo: { title } in a comment\nconst x = 1;`)).toEqual([]);
    expect(findSeoWrites(`const q = "query { product { seo { title } } }";`)).toEqual([]);
    // CRLF (Windows checkout) gives the same line numbers
    expect(findSeoWrites(`const a = 1;\r\nconst b = { seo: x };\r\n`)).toEqual([2]);
  });

  it("no file outside the allowed list writes SEO", () => {
    const offenders: string[] = [];
    for (const dir of ["server", "shared", "scripts"]) {
      for (const file of files(join(root, dir))) {
        const rel = relative(root, file).split("\\").join("/");
        if (rel in ALLOWED || rel === SERVICE) continue;
        for (const line of findSeoWrites(readLf(file))) offenders.push(`${rel}:${line}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("in the publish service, SEO appears only inside syncSeoToShopify, which calls the gate", () => {
    const src = readLf(join(root, SERVICE));
    const [from, to] = methodRange(src, "syncSeoToShopify");
    const outside = findSeoWrites(src).filter((l) => l < from || l > to);
    expect(outside).toEqual([]);
    const body = src.split("\n").slice(from - 1, to).join("\n");
    expect(body).toMatch(/gateSeoWrite\(decideSeoWrite\(/);
  });
});
