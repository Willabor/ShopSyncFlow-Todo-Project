/**
 * Content Studio walkthrough fixes, server side (2026-12-09):
 * - C9: a Google Trends failure is "no data" with a warning, never a real 0%.
 * - Size-chart lookups used by Generate only return ACTIVE charts, so a chart
 *   switched off can no longer reach a description.
 * Fake db and fake Trends: no connection, no network.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({
  where: [] as any[],
  rows: [] as any[],
  trends: { fail: true, value: [40, 10] as number[] },
}));

vi.mock("../db", () => {
  const chain: any = {
    select: () => chain,
    from: () => chain,
    where: (c: any) => { h.where.push(c); return chain; },
    orderBy: () => chain,
    limit: async () => h.rows,
    then: (res: any, rej: any) => Promise.resolve(h.rows).then(res, rej),
  };
  return { db: chain, pool: {} };
});

vi.mock("google-trends-api", () => ({
  default: {
    interestOverTime: async ({ keyword }: { keyword: string[] }) => {
      if (h.trends.fail) {
        throw Object.assign(new Error("blocked"), { requestBody: "302 Moved google.com/sorry" });
      }
      return JSON.stringify({ default: { timelineData: [{ value: keyword.map((_, i) => h.trends.value[i] ?? 0) }] } });
    },
  },
}));

import { storage } from "../storage";
import * as trends from "../services/google-trends.service";

const dialect = new PgDialect();
const whereSql = () => dialect.sqlToQuery(h.where[h.where.length - 1]);

describe("size-chart lookups return only active charts", () => {
  beforeEach(() => { h.where.length = 0; h.rows = []; });

  it("getBrandSizeChartByCategory filters vendor, exact category and is_active", async () => {
    await storage.getBrandSizeChartByCategory("thrds", "Jeans");
    const { sql, params } = whereSql();
    expect(sql).toMatch(/"is_active" = \$\d/);
    expect(params).toEqual(expect.arrayContaining(["thrds", "Jeans", true]));
  });

  it("getMostUsedSizeChart (the Generate fallback) filters is_active too", async () => {
    await storage.getMostUsedSizeChart("thrds", "Jeans");
    const { sql, params } = whereSql();
    expect(sql).toMatch(/"is_active" = \$\d/);
    expect(params).toEqual(expect.arrayContaining(["thrds", "Jeans", true]));
  });
});

describe("C9 Google Trends failure is visible", () => {
  beforeEach(() => { h.trends.fail = true; });

  it("every batch failing -> trendsUnavailable + warning, each keyword noData, nothing 'highest'", async () => {
    const r = await trends.compareKeywordVariations("stacked ripped jeans", undefined, "jeans");
    expect(r.trendsUnavailable).toBe(true);
    expect(r.warning).toBe(trends.TRENDS_UNAVAILABLE_WARNING);
    expect(r.variations.length).toBeGreaterThan(0);
    expect(r.variations.every((v) => v.noData === true)).toBe(true);
    expect(r.variations.some((v) => v.isHighest)).toBe(false);
  });

  it("the focus-keyword suggestion carries the warning", async () => {
    const s = await trends.suggestFocusKeyword("Stacked Ripped Jeans", undefined, "Jeans");
    expect(s.confidence).toBe("low");
    expect(s.warning).toBe(trends.TRENDS_UNAVAILABLE_WARNING);
  });

  it("when Trends answers, no warning and the real numbers are kept", async () => {
    h.trends.fail = false;
    const r = await trends.compareKeywordVariations("stacked ripped jeans", undefined, "jeans");
    expect(r.trendsUnavailable).toBe(false);
    expect(r.warning).toBeUndefined();
    expect(r.variations[0].noData).toBeUndefined();
    expect(r.variations[0].isHighest).toBe(true);
    expect(r.variations[0].relativeInterest).toBe(40);
  });
});
