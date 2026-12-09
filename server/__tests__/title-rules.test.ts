import { describe, it, expect, vi } from "vitest";
import {
  TITLE_FORMAT,
  checkProductTitle,
  containsExactPhrase,
  describeTitleProblem,
  formatTitleColorSuffix,
  productDivisionFromData,
  titleDivision,
  type TitleContext,
} from "../../shared/title-rules";
import { generateCheckedTitles } from "../services/title-check";
import { buildTitlePrompt } from "../services/gemini-content.service";

// The Thrds walkthrough product (Content Studio, 2026-12-09 16:28Z).
const THRDS: TitleContext = {
  focusKeyword: "stacked jeans",
  brand: "Thrds",
  color: "Black",
  division: "boys",
  productName: "Boys Stacked Ripped Jeans",
};

// The 5 titles the app generated (Speedy's report). All must fail today's rules.
const GENERATED_16_28Z = [
  "Thrds Unisex Boys Stacked Ripped Jeans - Relaxed Fit - Black",
  "Thrds Unisex Boys Stacked Ripped Jeans - Distressed Denim - Black",
  "Thrds Unisex Boys Stacked Ripped Jeans - Streetwear Style - Black",
  "Thrds Unisex Boys Stacked Ripped Jeans - Cotton Stretch - Black",
  "Thrds Unisex Boys Stacked Ripped Jeans - Casual Apparel - Black",
];

describe("title rules: exact focus keyword", () => {
  it("passes Willabor's hand-edited title (Brand / Gender / Product / Fit / Color)", () => {
    const t = "Thrds Boys Ripped Stacked Jeans - Flare Fit - Black";
    expect(t.length).toBe(51);
    expect(checkProductTitle(t, THRDS)).toEqual([]);
  });

  it("passes the short example without fit", () => {
    expect(checkProductTitle("Thrds Boys Ripped Stacked Jeans - Black", THRDS)).toEqual([]);
  });

  it("fails 'Stacked Ripped Jeans': the words are there, but not back to back", () => {
    const codes = checkProductTitle("Thrds Boys Stacked Ripped Jeans - Black", THRDS);
    expect(codes).toContain("keyword:'stacked jeans' missing");
  });

  it("matches whole words only, case and punctuation ignored", () => {
    expect(containsExactPhrase("Thrds Boys Ripped STACKED-JEANS - Black", "stacked jeans")).toBe(true);
    expect(containsExactPhrase("Thrds Boys Unstacked Jeans", "stacked jeans")).toBe(false);
    expect(containsExactPhrase("Men's Jeans", "mens jeans")).toBe(true);
  });

  it("reports an empty focus keyword instead of passing", () => {
    expect(checkProductTitle("Thrds Boys Ripped Stacked Jeans - Black", { ...THRDS, focusKeyword: "" })).toContain(
      "keyword:none-set"
    );
  });
});

describe("title rules: the 5 titles generated at 16:28Z", () => {
  it.each(GENERATED_16_28Z)("fails: %s", (title) => {
    const codes = checkProductTitle(title, THRDS);
    expect(codes).toContain("keyword:'stacked jeans' missing");
    expect(codes).toContain("gender:'unisex'");
  });

  it("4 of 5 are over 60 characters", () => {
    const long = GENERATED_16_28Z.filter((t) => checkProductTitle(t, THRDS).some((c) => c.startsWith("length:")));
    expect(long).toHaveLength(4);
  });
});

describe("title rules: brand, color, gender", () => {
  it("brand must lead, color must end the title", () => {
    const codes = checkProductTitle("Boys Ripped Stacked Jeans By Thrds In Black Wash", THRDS);
    expect(codes).toContain("brand:'Thrds' not first");
    expect(codes).toContain("color:'- Black' not last");
  });

  it("flags Men's on a Boys product, allows Kids on a Boys product", () => {
    expect(checkProductTitle("Thrds Men's Ripped Stacked Jeans - Black", THRDS)).toContain("gender:'mens'");
    expect(checkProductTitle("Thrds Kids Ripped Stacked Jeans - Black", THRDS)).toEqual([]);
  });

  it("a gender word that is part of the product name is not a gender claim", () => {
    const ctx: TitleContext = {
      focusKeyword: "graphic tee",
      brand: "Rebel Minds",
      color: "Black",
      division: "men",
      productName: "Spider Man Graphic Tee",
    };
    expect(checkProductTitle("Rebel Minds Men's Spider Man Graphic Tee - Black", ctx)).toEqual([]);
  });

  it("the color style lives in TITLE_FORMAT", () => {
    expect(formatTitleColorSuffix("BLACK")).toBe(" - Black");
    const saved = TITLE_FORMAT.colorStyle;
    TITLE_FORMAT.colorStyle = "paren";
    try {
      expect(formatTitleColorSuffix("black")).toBe(" (Black)");
      expect(checkProductTitle("Thrds Boys Ripped Stacked Jeans (Black)", THRDS)).toEqual([]);
    } finally {
      TITLE_FORMAT.colorStyle = saved;
    }
  });

  it("problem codes read in plain words", () => {
    expect(describeTitleProblem("keyword:'stacked jeans' missing")).toBe(
      "Focus keyword 'stacked jeans' is not in the title word for word"
    );
    expect(describeTitleProblem("length:63>60")).toBe("Too long (63 characters, max 60)");
  });
});

describe("gender comes from our data, never a Unisex default (Q1)", () => {
  it("product type first, then the product name", () => {
    expect(productDivisionFromData("Boys-Bottoms-Jeans", "Stacked Jeans")).toBe("boys");
    expect(productDivisionFromData(null, "Boys Stacked Ripped Jeans")).toBe("boys");
    expect(productDivisionFromData("Bottoms", "Stacked Jeans")).toBeNull();
  });

  it("a Google 'Kids' category no longer becomes Unisex", () => {
    expect(titleDivision({ productName: "Stacked Jeans", googleCategory: { gender: "Kids" } })).toBeNull();
    expect(titleDivision({ productName: "Boys Stacked Jeans", googleCategory: { gender: "Kids" } })).toBe("boys");
    expect(titleDivision({ productName: "Stacked Jeans" })).toBeNull();
    expect(titleDivision({ productName: "Stacked Jeans", googleCategory: { gender: "Men" } })).toBe("men");
  });
});

describe("title prompt", () => {
  const params = {
    productName: "BOYS STACKED RIPPED JEANS",
    brand: "Thrds",
    category: "Boys Clothing",
    color: "BLACK",
    targetKeyword: "stacked jeans",
    googleCategory: { gender: "Kids" },
  } as any;

  it("demands the exact keyword, uses Boys, and has no padding or Unisex", () => {
    const p = buildTitlePrompt(params);
    expect(p).toContain('exact phrase "stacked jeans" word for word');
    expect(p).toContain('Gender "Boys"');
    expect(p).not.toMatch(/Gender "Unisex"|- Gender: Unisex/);
    expect(p).not.toMatch(/55-60|Cotton Blend|Denim Stretch|Relaxed Baggy/);
    expect(p).toContain(`At most ${TITLE_FORMAT.maxChars} characters`);
    expect(p).toContain("Fit: none given - use NO fit words");
  });

  it("uses the fit only when our data has one", () => {
    expect(buildTitlePrompt({ ...params, fitType: "Flare Fit" })).toContain('Fit "Flare Fit"');
  });
});

describe("generateCheckedTitles: check in code, retry once", () => {
  const params = {
    productName: "Boys Stacked Ripped Jeans",
    brand: "Thrds",
    color: "Black",
    targetKeyword: "stacked jeans",
  };

  it("retries with the problems and puts passing titles first", async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce(GENERATED_16_28Z)
      .mockResolvedValueOnce(["Thrds Boys Ripped Stacked Jeans - Black"]);
    const r = await generateCheckedTitles(params, generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1][0].retryFeedback).toContain("keyword:'stacked jeans' missing");
    expect(r.retried).toBe(true);
    expect(r.titles[0]).toBe("Thrds Boys Ripped Stacked Jeans - Black");
    expect(r.titleChecks[0].problems).toEqual([]);
    // Titles that still fail are returned marked, never silently.
    expect(r.titleChecks.slice(1).every((c) => c.problems.length > 0)).toBe(true);
    expect(r.titles).toHaveLength(5);
  });

  it("no retry when every title passes", async () => {
    const generate = vi.fn().mockResolvedValue(["Thrds Boys Ripped Stacked Jeans - Black"]);
    const r = await generateCheckedTitles(params, generate);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(r.retried).toBe(false);
  });

  it("T1: no focus keyword = one notice, no per-title mark, generate called ONCE", async () => {
    const generate = vi.fn().mockResolvedValue(["Thrds Boys Ripped Stacked Jeans - Black", "Thrds Boys Stacked Ripped Jeans - Black"]);
    const r = await generateCheckedTitles({ ...params, targetKeyword: "" }, generate);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(r.retried).toBe(false);
    expect(r.notice).toMatch(/Set a Focus Keyword first/);
    expect(r.titleChecks.every((c) => !c.problems.includes("keyword:none-set"))).toBe(true);
  });

  it("T1: no keyword but a fixable problem (too long) still retries once", async () => {
    const long = "Thrds Boys Ripped Stacked Jeans With Extra Words Added Here - Black";
    const generate = vi.fn().mockResolvedValueOnce([long]).mockResolvedValueOnce(["Thrds Boys Ripped Stacked Jeans - Black"]);
    const r = await generateCheckedTitles({ ...params, targetKeyword: "" }, generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1][0].retryFeedback).toEqual([`length:${long.length}>60`]);
    expect(r.titles[0]).toBe("Thrds Boys Ripped Stacked Jeans - Black");
  });

  it("'N/A' color (Content Studio's no-color value) is no color", () => {
    expect(formatTitleColorSuffix("N/A")).toBe("");
    expect(checkProductTitle("Thrds Boys Ripped Stacked Jeans", { ...THRDS, color: "N/A" })).toEqual([]);
  });

  it("a failed retry keeps the first attempt, marked", async () => {
    const generate = vi.fn().mockResolvedValueOnce(GENERATED_16_28Z).mockRejectedValueOnce(new Error("quota"));
    const r = await generateCheckedTitles(params, generate);
    expect(r.titles).toEqual(GENERATED_16_28Z);
    expect(r.titleChecks.every((c) => c.problems.length > 0)).toBe(true);
  });
});

describe("ChatDev should-fix: fact words in a title must be in our data", () => {
  const params = {
    productName: "Boys Stacked Ripped Jeans",
    brand: "Thrds",
    color: "Black",
    targetKeyword: "stacked jeans",
    productType: "Boys-Bottoms-Jeans",
  };

  it("'Denim' with no denim in our data is flagged on the title, and fed to the retry", async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce(["Thrds Boys Ripped Stacked Jeans Denim - Black"])
      .mockResolvedValueOnce(["Thrds Boys Ripped Stacked Jeans - Black"]);
    const r = await generateCheckedTitles(params, generate);
    expect(generate.mock.calls[1][0].retryFeedback).toContain("fabric:'denim' not in our data");
    expect(r.titles[0]).toBe("Thrds Boys Ripped Stacked Jeans - Black");
    const denim = r.titleChecks.find((c) => /denim/i.test(c.title))!;
    expect(denim.problems).toContain("fabric:'denim' not in our data");
    expect(describeTitleProblem("fabric:'denim' not in our data")).toBe("Invented fabric: 'denim' not in our data");
  });

  it("'Denim' passes when our data says denim (enrichment material)", async () => {
    const generate = vi.fn().mockResolvedValueOnce(["Thrds Boys Ripped Stacked Jeans Denim - Black"]);
    const r = await generateCheckedTitles({ ...params, enrichedData: { materialComposition: "98% cotton denim" } }, generate);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(r.titleChecks[0].problems).toEqual([]);
  });
});
