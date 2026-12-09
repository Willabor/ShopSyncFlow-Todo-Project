/**
 * Size-guide drawer rules (Willabor 2026-12-08, via Speedy #27295): when the
 * store's size-guide drawer shows the brand chart for a product, the
 * description must NOT also carry ShopSyncFlow's "📏 View Size Chart" block.
 * Never two charts on one page.
 *
 * The rules are the store's `size_chart_rule` metaobjects, read live (cached a
 * few minutes): more brands are added every week, so nothing is hard-coded.
 *   vendor_is       product vendor equals (lowercase)
 *   type_contains   product type contains (lowercase)
 *   title_contains  product title contains (lowercase)
 *   type_excludes   product type must NOT contain (lowercase)
 *   priority        which chart the drawer shows; not used for "matches or not"
 * A field may be one text value or a JSON list of values; an empty field does
 * not constrain. A rule with no vendor, type or title condition is ignored.
 * A rule counts only if it is ACTIVE and its chart is set (Speedy #27302): the
 * drawer reads ACTIVE entries only, so stripping on a DRAFT rule or a rule
 * with no chart would leave the page with zero charts.
 *
 * Fail-closed (Speedy + ChatDev, #27297-27299): if the rules cannot be read,
 * the chart block is LEFT OUT for every product. A missing description chart
 * costs little; a second, wrong chart costs a wrong size.
 */

export interface SizeChartRule {
  vendorIs: string[];
  typeContains: string[];
  titleContains: string[];
  typeExcludes: string[];
  priority: number;
  /** ACTIVE (or no publishable capability) and the chart reference is set */
  live: boolean;
}

export interface ProductForRule {
  vendor?: string | null;
  productType?: string | null;
  title?: string | null;
}

type Gql = (query: string, variables: Record<string, any>) => Promise<any>;

/**
 * Where the rules come from: SIZE_CHART_RULES_SOURCE = "shopify" (default; the
 * live metaobjects, needs the read_metaobjects scope) or "file" (a JSON copy at
 * SIZE_CHART_RULES_FILE: an array of { vendor_is, type_contains, title_contains,
 * type_excludes, priority, chart, status? }, each one text or a list; a rule
 * without a chart, or with status other than ACTIVE, does not count). Either way, a rule
 * source that cannot be read means the block is left out (fail-closed).
 */
export function sizeChartRulesSource(): "shopify" | "file" {
  return process.env.SIZE_CHART_RULES_SOURCE?.trim().toLowerCase() === "file" ? "file" : "shopify";
}

/** Shown in the app (not only the log) so the editor sees why a chart is missing. */
export const SIZE_CHART_NOTICE = {
  "rule-matches": "Size chart left out of the description: the store's size-guide drawer shows the brand chart for this product.",
  "rules-unreadable": "Size-chart rules could not be read, so the description's size chart was left out (no risk of two charts). Ask ChatDev/Flow to check the rules source.",
} as const;

async function readRulesFile(): Promise<SizeChartRule[]> {
  const path = process.env.SIZE_CHART_RULES_FILE?.trim();
  if (!path) throw new Error("SIZE_CHART_RULES_SOURCE=file but SIZE_CHART_RULES_FILE is not set");
  const { readFile } = await import("node:fs/promises");
  const data = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(data)) throw new Error("size-chart rules file: expected a JSON array");
  return data.map((r: Record<string, unknown>) =>
    ruleFromFields(
      Object.entries(r).filter(([key]) => key !== "status").map(([key, value]) => ({
        key,
        value: value === null || value === undefined ? null : Array.isArray(value) ? JSON.stringify(value) : String(value),
      })),
      (r.status as string | undefined) ?? null,
    ),
  );
}

const CACHE_MS = 5 * 60 * 1000;
const MAX_PAGES = 20; // 250 rules a page
let cache: { at: number; rules: SizeChartRule[] } | null = null;

/** One metaobject field value -> lowercase, trimmed, non-empty values. */
export function fieldValues(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  let list: unknown[] = [value];
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) list = parsed;
    } catch { /* plain text that starts with "[" */ }
  }
  return list.map((v) => String(v ?? "").trim().toLowerCase()).filter(Boolean);
}

export function ruleFromFields(fields: Array<{ key: string; value: string | null }>, status?: string | null): SizeChartRule {
  const get = (k: string) => fields.find((f) => f.key === k)?.value ?? null;
  const priority = Number(get("priority"));
  const active = status === undefined || status === null || String(status).toUpperCase() === "ACTIVE";
  return {
    live: active && !!get("chart")?.trim(),
    vendorIs: fieldValues(get("vendor_is")),
    typeContains: fieldValues(get("type_contains")),
    titleContains: fieldValues(get("title_contains")),
    typeExcludes: fieldValues(get("type_excludes")),
    priority: Number.isFinite(priority) ? priority : 0,
  };
}

const RULES_QUERY = `
  query SizeChartRules($cursor: String) {
    metaobjects(type: "size_chart_rule", first: 250, after: $cursor) {
      nodes { capabilities { publishable { status } } fields { key value } }
      pageInfo { hasNextPage endCursor }
    }
  }`;

/** Reads all size_chart_rule rules from the configured source (cached CACHE_MS). Throws if they cannot be read. */
export async function loadSizeChartRules(gql: Gql | null, now: number = Date.now()): Promise<SizeChartRule[]> {
  if (cache && now - cache.at < CACHE_MS) return cache.rules;
  if (sizeChartRulesSource() === "file") {
    const fromFile = await readRulesFile();
    cache = { at: now, rules: fromFile };
    return fromFile;
  }
  if (!gql) throw new Error("no Shopify connection");
  const rules: SizeChartRule[] = [];
  let cursor: string | null = null;
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await gql(RULES_QUERY, { cursor });
    const conn = data?.metaobjects;
    if (!conn || !Array.isArray(conn.nodes)) throw new Error("size_chart_rule: unexpected response (no metaobjects)");
    for (const node of conn.nodes) rules.push(ruleFromFields(node?.fields ?? [], node?.capabilities?.publishable?.status ?? null));
    if (!conn.pageInfo?.hasNextPage) { complete = true; break; }
    cursor = conn.pageInfo.endCursor;
  }
  // A partial rule list could miss a matching rule and keep a second chart: fail-closed (ChatDev review nit 1)
  if (!complete) throw new Error(`size_chart_rule: more than ${MAX_PAGES * 250} rules, list incomplete`);
  cache = { at: now, rules };
  return rules;
}

export function clearSizeChartRuleCache(): void {
  cache = null;
}

const lc = (s?: string | null) => (s ?? "").trim().toLowerCase();

/**
 * Does one rule match the product? `typeKnown: false` (Content Studio, where
 * the Shopify type is not chosen yet) treats the type conditions as met, so
 * the chart is left out whenever the rule could apply (fail-closed).
 */
export function ruleMatches(rule: SizeChartRule, p: ProductForRule, opts: { typeKnown?: boolean } = {}): boolean {
  const typeKnown = opts.typeKnown !== false;
  if (!rule.live) return false;
  if (!rule.vendorIs.length && !rule.typeContains.length && !rule.titleContains.length) return false;
  const vendor = lc(p.vendor), type = lc(p.productType), title = lc(p.title);
  if (rule.vendorIs.length && !rule.vendorIs.includes(vendor)) return false;
  if (rule.titleContains.length && !rule.titleContains.some((t) => title.includes(t))) return false;
  if (typeKnown) {
    if (rule.typeContains.length && !rule.typeContains.some((t) => type.includes(t))) return false;
    if (rule.typeExcludes.some((t) => type.includes(t))) return false;
  }
  return true;
}

export function matchesDrawerRule(p: ProductForRule, rules: SizeChartRule[], opts: { typeKnown?: boolean } = {}): boolean {
  return rules.some((r) => ruleMatches(r, p, opts));
}

/**
 * Should the description carry ShopSyncFlow's own chart block? false when a
 * drawer rule matches, and false when the rules cannot be read (fail-closed).
 */
export async function descriptionMayHaveChart(
  p: ProductForRule,
  gql: Gql | null,
  opts: { typeKnown?: boolean } = {},
): Promise<{ allowed: boolean; reason: "no-rule" | "rule-matches" | "rules-unreadable" }> {
  try {
    const rules = await loadSizeChartRules(gql);
    return matchesDrawerRule(p, rules, opts)
      ? { allowed: false, reason: "rule-matches" }
      : { allowed: true, reason: "no-rule" };
  } catch (e: any) {
    console.warn(`[size-chart] size_chart_rule read failed: chart block left out (${String(e?.message ?? e).slice(0, 200)})`);
    return { allowed: false, reason: "rules-unreadable" };
  }
}

// The "📏 View Size Chart" label left behind when Shopify's editor dropped the
// <details>/<summary>/<table> (58 stored descriptions): as its own paragraph
// (<p><strong>…</strong></p>, <p><span>…</span><span></span></p>) or as a bare
// <strong> on its own line; plus the "Measurement Guide" box that follows it.
const LABEL = String.raw`(?:<(?:strong|span|b|em)\b[^>]*>\s*)*(?:📏\s*)?View Size Chart\s*(?:<\/(?:strong|span|b|em)>\s*)*(?:<span\b[^>]*>\s*<\/span>\s*)*`;
const ORPHAN_LABEL = new RegExp(
  String.raw`[ \t]*(?:<p\b[^>]*>\s*${LABEL}<\/p>|(?<=^|\n)[ \t]*<strong\b[^>]*>\s*(?:📏\s*)?View Size Chart\s*<\/strong>[ \t]*(?=\n|$))` +
    String.raw`(?:\s*<div\b[^>]*>\s*<strong>\s*Measurement Guide:?\s*<\/strong>[\s\S]*?<\/div>)?[ \t]*\n?`,
  "gi",
);

/**
 * Removes ShopSyncFlow's chart block: a <details> that holds "View Size Chart"
 * or a size-chart-table, any bare <table class="size-chart-table">, and an
 * orphaned "📏 View Size Chart" label (with its Measurement Guide box). Only
 * the block (and the one line break next to it) is removed; the rest of the
 * description is left byte-for-byte as it was. "View Size Chart" inside a
 * sentence is not touched.
 */
export function stripSizeChartBlock(html: string): string {
  if (!html) return html;
  let out = html.replace(
    /[ \t]*\n?[ \t]*<details\b[^>]*>((?:(?!<\/?details\b)[\s\S])*)<\/details>[ \t]*\n?/gi,
    (whole, inner: string) => (/View Size Chart|size-chart-table/i.test(inner) ? "" : whole),
  );
  out = out.replace(
    /[ \t]*<table\b[^>]*class\s*=\s*["'][^"']*\bsize-chart-table\b[^"']*["'][^>]*>[\s\S]*?<\/table>[ \t]*\n?/gi,
    "",
  );
  out = out.replace(ORPHAN_LABEL, "");
  return out;
}

export function hasSizeChartBlock(html: string | null | undefined): boolean {
  return !!html && /View Size Chart|size-chart-table/i.test(html);
}
