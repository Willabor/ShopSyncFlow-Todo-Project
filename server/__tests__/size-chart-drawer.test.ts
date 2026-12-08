/**
 * Size-guide drawer rules (Willabor 2026-12-08): when a size_chart_rule
 * matches, the description carries no "View Size Chart" block. Fake Shopify
 * GraphQL: no network, no token.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  process.env.SHOPIFY_STORE_URL = "example.myshopify.com";
  process.env.SHOPIFY_ACCESS_TOKEN = "shpat_test_NOT_A_REAL_TOKEN";
});
vi.mock("../storage", () => ({ storage: {} }));
vi.mock("../db", () => ({ db: {}, pool: {} }));

import {
  fieldValues, ruleFromFields, ruleMatches, matchesDrawerRule, loadSizeChartRules, clearSizeChartRuleCache,
  descriptionMayHaveChart, stripSizeChartBlock, hasSizeChartBlock, SIZE_CHART_NOTICE, type SizeChartRule,
} from "../services/size-chart-rules";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShopifyPublishService } from "../services/shopify-publish.service";

const CHART = "gid://shopify/Metaobject/734687297768";
const node = (f: Record<string, string | null>, status: string | null = "ACTIVE") => ({
  capabilities: { publishable: { status } },
  fields: Object.entries({ chart: CHART, ...f }).map(([key, value]) => ({ key, value })),
});
const page = (nodes: any[], next: string | null = null) => ({ metaobjects: { nodes, pageInfo: { hasNextPage: !!next, endCursor: next } } });

// Rules shaped like the store's (Rebel Minds men's tees; Jordan Craig men's tops; WaiMea jeans)
const RULES = [
  node({ vendor_is: "Rebel Minds", type_contains: "T-Shirts", title_contains: null, type_excludes: "kids", priority: "10" }),
  node({ vendor_is: "Jordan Craig", type_contains: '["shirts","hoodies"]', title_contains: null, type_excludes: '["kids","youth"]', priority: "5" }),
  node({ vendor_is: "WaiMea", type_contains: null, title_contains: '["stacked","skinny"]', type_excludes: null, priority: "1" }),
];

const TABLE = '<table class="size-chart-table">\n<tr><th>Size</th><th>Chest</th></tr>\n<tr><td>M</td><td>40</td></tr>\n</table>';
const DESC_WITH_BLOCK = `<p>Intro.</p>\n\n<h2>Size &amp; Fit</h2>\n<ul><li>Sizing Guide: Refer to the size chart</li></ul>\n\n<details>\n  <summary><strong>📏 View Size Chart</strong></summary>\n  ${TABLE}\n</details>\n\n<h2>Product Details</h2>\n<p>Cotton tee.</p>`;
const DESC_WITHOUT_BLOCK = `<p>Intro.</p>\n\n<h2>Size &amp; Fit</h2>\n<ul><li>Sizing Guide: Refer to the size chart</li></ul>\n\n<h2>Product Details</h2>\n<p>Cotton tee.</p>`;

beforeEach(() => {
  clearSizeChartRuleCache();
  delete process.env.SIZE_CHART_RULES_SOURCE;
  delete process.env.SIZE_CHART_RULES_FILE;
});

describe("rule fields and matching (lowercase; type_excludes not contained)", () => {
  it("a field is one text or a JSON list", () => {
    expect(fieldValues("Rebel Minds")).toEqual(["rebel minds"]);
    expect(fieldValues('["Shirts", " Hoodies "]')).toEqual(["shirts", "hoodies"]);
    expect(fieldValues(null)).toEqual([]);
    expect(fieldValues("")).toEqual([]);
  });

  const rules = RULES.map((n) => ruleFromFields(n.fields));
  it("vendor equal + type contains", () => {
    expect(matchesDrawerRule({ vendor: "REBEL MINDS", productType: "Men's T-Shirts", title: "Lovesickness Tee" }, rules)).toBe(true);
    expect(matchesDrawerRule({ vendor: "Rebel Minds", productType: "Men's Jeans", title: "x" }, rules)).toBe(false);
    expect(matchesDrawerRule({ vendor: "Rebel Minds Kids", productType: "T-Shirts", title: "x" }, rules)).toBe(false); // equal, not contains
  });
  it("type_excludes blocks the match", () => {
    expect(matchesDrawerRule({ vendor: "Jordan Craig", productType: "Kids Hoodies", title: "x" }, rules)).toBe(false);
    expect(matchesDrawerRule({ vendor: "Jordan Craig", productType: "Men's Hoodies", title: "x" }, rules)).toBe(true);
  });
  it("title contains (any of a list)", () => {
    expect(matchesDrawerRule({ vendor: "WaiMea", productType: "Jeans", title: "WaiMea Stacked Jeans - Blue" }, rules)).toBe(true);
    expect(matchesDrawerRule({ vendor: "WaiMea", productType: "Jeans", title: "WaiMea Straight Jeans" }, rules)).toBe(false);
  });
  it("a brand with no rule never matches; a rule with no condition is ignored", () => {
    expect(matchesDrawerRule({ vendor: "Roku Studio", productType: "T-Shirts", title: "x" }, rules)).toBe(false);
    const empty: SizeChartRule = { vendorIs: [], typeContains: [], titleContains: [], typeExcludes: ["kids"], priority: 0, live: true };
    expect(ruleMatches(empty, { vendor: "Any", productType: "Shirts", title: "x" })).toBe(false);
  });
  it("type unknown (Content Studio): type conditions count as met", () => {
    expect(matchesDrawerRule({ vendor: "Rebel Minds", title: "Tee" }, rules, { typeKnown: false })).toBe(true);
    expect(matchesDrawerRule({ vendor: "Roku Studio", title: "Tee" }, rules, { typeKnown: false })).toBe(false);
  });
});

describe("rules are read live (no hard-coded brands)", () => {
  it("reads every page, then caches", async () => {
    const gql = vi.fn()
      .mockResolvedValueOnce(page([RULES[0]], "c1"))
      .mockResolvedValueOnce(page([RULES[1], RULES[2]]));
    const rules = await loadSizeChartRules(gql, 1000);
    expect(rules.map((r) => r.vendorIs[0])).toEqual(["rebel minds", "jordan craig", "waimea"]);
    expect(gql.mock.calls[0][0]).toContain('type: "size_chart_rule"');
    expect(gql.mock.calls[1][1]).toEqual({ cursor: "c1" });
    await loadSizeChartRules(gql, 1000 + 60_000);
    expect(gql).toHaveBeenCalledTimes(2);
  });
  it("more pages than the limit: the read fails (fail-closed), not a silent partial list", async () => {
    const gql = vi.fn().mockResolvedValue(page([RULES[0]], "next"));
    await expect(loadSizeChartRules(gql, 5000)).rejects.toThrow(/list incomplete/);
    expect(gql).toHaveBeenCalledTimes(20);
  });
  it("a new brand's rule applies on the next read, no code change", async () => {
    const gql = vi.fn().mockResolvedValue(page([node({ vendor_is: "Brand New Co", type_contains: "Shirts" })]));
    const d = await descriptionMayHaveChart({ vendor: "Brand New Co", productType: "Shirts", title: "x" }, gql);
    expect(d).toEqual({ allowed: false, reason: "rule-matches" });
  });
});

describe("strip: only the block goes, the rest stays byte-identical", () => {
  it("removes the <details> View Size Chart block", () => {
    expect(stripSizeChartBlock(DESC_WITH_BLOCK)).toBe(DESC_WITHOUT_BLOCK);
    expect(hasSizeChartBlock(stripSizeChartBlock(DESC_WITH_BLOCK))).toBe(false);
  });
  it("removes a bare size-chart-table", () => {
    expect(stripSizeChartBlock(`<p>A</p>\n${TABLE}\n<p>B</p>`)).toBe("<p>A</p>\n<p>B</p>");
  });
  it("removes the orphaned label Shopify's editor left (shapes found in the app DB)", () => {
    const after = "</ul>\n<h2>Material</h2>";
    // <p><strong>, with the Measurement Guide box
    expect(stripSizeChartBlock('</ul>\n<p><strong>📏 View Size Chart</strong></p>\n<div style="padding: 8px;">\n<strong>Measurement Guide:</strong><br><strong>A</strong> = Waist</div>\n<h2>Material</h2>')).toBe(after);
    // <p><span> + empty span
    expect(stripSizeChartBlock("</ul>\n<p><span>📏 View Size Chart</span><span></span></p>\n<h2>Material</h2>")).toBe(after);
    // bare <strong> on its own line
    expect(stripSizeChartBlock("</ul>\n\n  <strong>📏 View Size Chart</strong>\n<h2>Material</h2>")).toBe("</ul>\n\n<h2>Material</h2>");
  });
  it('"View Size Chart" inside a sentence is not touched', () => {
    const s = "<p>Tap <strong>View Size Chart</strong> in the size guide to compare.</p>";
    expect(stripSizeChartBlock(s)).toBe(s);
  });
  it("leaves other <details> and a description without the block untouched", () => {
    const other = "<p>A</p>\n<details><summary>Shipping</summary><p>x</p></details>\n<p>B</p>";
    expect(stripSizeChartBlock(other)).toBe(other);
    expect(stripSizeChartBlock(DESC_WITHOUT_BLOCK)).toBe(DESC_WITHOUT_BLOCK);
    expect(stripSizeChartBlock(other + "\n" + DESC_WITH_BLOCK)).toBe(other + "\n" + DESC_WITHOUT_BLOCK);
  });
});

describe('"Update on Shopify" body_html (the 81 products with a stale block in the app DB)', () => {
  const service = new ShopifyPublishService() as any;
  const product = { title: "Rebel Minds Men Lovesickness Tapestry Tee - Black", vendor: "Rebel Minds", description: DESC_WITH_BLOCK };

  it("a matching rule: the stale block does not go back", async () => {
    service.makeGraphQLRequest = vi.fn().mockResolvedValue(page(RULES));
    const body = await service.descriptionForShopify(product, "Men's T-Shirts");
    expect(body).toBe(DESC_WITHOUT_BLOCK);
    expect(body).not.toContain("size-chart-table");
  });

  it("no rule for the product: today's output, block kept", async () => {
    service.makeGraphQLRequest = vi.fn().mockResolvedValue(page(RULES));
    const body = await service.descriptionForShopify({ ...product, vendor: "Roku Studio" }, "T-Shirts");
    expect(body).toBe(DESC_WITH_BLOCK);
  });

  it("FAIL-CLOSED: a product WITH a matching rule while the rule read fails gets no size-chart-table and no second chart", async () => {
    service.makeGraphQLRequest = vi.fn().mockRejectedValue(new Error("Shopify GraphQL API 403: access denied for metaobjects"));
    const body = await service.descriptionForShopify(product, "Men's T-Shirts");
    expect(body).not.toContain("size-chart-table");
    expect(body).not.toContain("View Size Chart");
    expect(body).toBe(DESC_WITHOUT_BLOCK);
  });

  it("a description without the block: the rules are not even read", async () => {
    service.makeGraphQLRequest = vi.fn();
    expect(await service.descriptionForShopify({ ...product, description: DESC_WITHOUT_BLOCK }, "T-Shirts")).toBe(DESC_WITHOUT_BLOCK);
    expect(service.makeGraphQLRequest).not.toHaveBeenCalled();
  });
});

describe("Generate description (Content Studio, type unknown)", () => {
  it("rule matches -> not allowed; rules unreadable -> not allowed; no rule -> allowed", async () => {
    const ok = vi.fn().mockResolvedValue(page(RULES));
    expect((await descriptionMayHaveChart({ vendor: "Rebel Minds", title: "Tee" }, ok, { typeKnown: false })).allowed).toBe(false);
    clearSizeChartRuleCache();
    expect((await descriptionMayHaveChart({ vendor: "Smoke Rise", title: "Tee" }, ok, { typeKnown: false })).allowed).toBe(true);
    clearSizeChartRuleCache();
    const broken = vi.fn().mockRejectedValue(new Error("500"));
    expect(await descriptionMayHaveChart({ vendor: "Rebel Minds", title: "Tee" }, broken, { typeKnown: false }))
      .toEqual({ allowed: false, reason: "rules-unreadable" });
    expect(await descriptionMayHaveChart({ vendor: "Rebel Minds", title: "Tee" }, null)).toEqual({ allowed: false, reason: "rules-unreadable" });
  });
});

describe("the rules source can be switched (SIZE_CHART_RULES_SOURCE)", () => {
  it("file: a JSON copy of the rules, no Shopify call", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rules-"));
    const file = join(dir, "rules.json");
    writeFileSync(file, JSON.stringify([{ vendor_is: "Rebel Minds", type_contains: ["T-Shirts"], type_excludes: "kids", priority: 10, chart: CHART }]));
    process.env.SIZE_CHART_RULES_SOURCE = "file";
    process.env.SIZE_CHART_RULES_FILE = file;
    const gql = vi.fn();
    expect(await descriptionMayHaveChart({ vendor: "Rebel Minds", productType: "T-Shirts", title: "x" }, gql))
      .toEqual({ allowed: false, reason: "rule-matches" });
    expect(gql).not.toHaveBeenCalled();
  });
  it("file source set but the file is missing: fail-closed", async () => {
    process.env.SIZE_CHART_RULES_SOURCE = "file";
    process.env.SIZE_CHART_RULES_FILE = "/nonexistent/rules.json";
    expect(await descriptionMayHaveChart({ vendor: "Roku Studio", productType: "T-Shirts", title: "x" }, vi.fn()))
      .toEqual({ allowed: false, reason: "rules-unreadable" });
  });
});

describe("the app shows why the chart is missing (not only the log)", () => {
  const service = new ShopifyPublishService() as any;
  it("rules unreadable (today: no read_metaobjects scope) -> notice for the editor", async () => {
    service.makeGraphQLRequest = vi.fn().mockRejectedValue(new Error("Access denied for metaobjects field. Required access: read_metaobjects"));
    const r = await service.descriptionForShopifyWithNotice({ title: "Tee", vendor: "Roku Studio", description: DESC_WITH_BLOCK }, "T-Shirts");
    expect(r.html).toBe(DESC_WITHOUT_BLOCK);
    expect(r.sizeChartNotice).toBe(SIZE_CHART_NOTICE["rules-unreadable"]);
  });
  it("no block or chart allowed -> no notice", async () => {
    service.makeGraphQLRequest = vi.fn().mockResolvedValue(page(RULES));
    const r = await service.descriptionForShopifyWithNotice({ title: "Tee", vendor: "Roku Studio", description: DESC_WITH_BLOCK }, "T-Shirts");
    expect(r).toEqual({ html: DESC_WITH_BLOCK });
  });
});

describe("a rule counts only if ACTIVE and its chart is set (mirrors the drawer)", () => {
  const p = { vendor: "Rebel Minds", productType: "Men-Tops-T-Shirts", title: "Lovesickness Tee" };
  // Speedy's real rule (rebel-minds-men-tees), single-text fields
  const real = { rule_name: "Rebel Minds — men's tees", vendor_is: "Rebel Minds", type_contains: "Men-Tops-T-Shirts", title_contains: null, type_excludes: "Women", priority: "90" };
  it("ACTIVE with a chart: matches", async () => {
    expect(await descriptionMayHaveChart(p, vi.fn().mockResolvedValue(page([node(real)])))).toEqual({ allowed: false, reason: "rule-matches" });
  });
  it("DRAFT: does not count (the drawer shows nothing, so the description keeps its chart)", async () => {
    expect(await descriptionMayHaveChart(p, vi.fn().mockResolvedValue(page([node(real, "DRAFT")])))).toEqual({ allowed: true, reason: "no-rule" });
  });
  it("chart null: does not count", async () => {
    expect(await descriptionMayHaveChart(p, vi.fn().mockResolvedValue(page([node({ ...real, chart: null })])))).toEqual({ allowed: true, reason: "no-rule" });
  });
  it("type_excludes 'Women' on the real rule", async () => {
    expect(await descriptionMayHaveChart({ ...p, productType: "Women-Tops-T-Shirts" }, vi.fn().mockResolvedValue(page([node(real)]))))
      .toEqual({ allowed: true, reason: "no-rule" });
  });
});
