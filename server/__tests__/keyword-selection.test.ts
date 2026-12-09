/**
 * Focus-keyword choice (walkthrough C6/C7) against Gamal's real Keyword Planner
 * numbers for THRDS Boys Stacked Ripped Jeans (#1825 in marketing/google-ads,
 * US, Dec 2025 - Oct 2026).
 */
import { describe, it, expect } from "vitest";
import {
  chooseFocusKeyword,
  genericSeeds,
  productDivision,
  productTypeWords,
  type PlannerMetric,
} from "../services/keyword-selection";

const PRODUCT = "THRDS Boys Stacked Ripped Jeans (Black)";
const CPC = 660_000; // $0.66 in micros

// Planner answers. "thrds" is folded into "threads" (the Meta app): identical numbers.
const planner: PlannerMetric[] = [
  { keyword: "thrds", monthlySearches: 450_000, competitionIndex: 2, lowTopPageBid: CPC, highTopPageBid: CPC },
  { keyword: "threads", monthlySearches: 450_000, competitionIndex: 2, lowTopPageBid: CPC, highTopPageBid: CPC },
  { keyword: "thrds jeans", monthlySearches: 0 },
  { keyword: "thrds stacked jeans", monthlySearches: 0 },
  { keyword: "thrds boys jeans", monthlySearches: 0 },
  { keyword: "boys stacked jeans", monthlySearches: 0, noData: true },
  { keyword: "boys ripped jeans", monthlySearches: 0, noData: true },
  { keyword: "stacked jeans for boys", monthlySearches: 0, noData: true },
  { keyword: "stacked jeans", monthlySearches: 33_100, competitionIndex: 100 },
  { keyword: "boys jeans", monthlySearches: 12_100, competitionIndex: 100 },
  { keyword: "mens stacked jeans", monthlySearches: 4_400, competitionIndex: 100 },
  { keyword: "youth stacked jeans", monthlySearches: 20, competitionIndex: 50 },
];

const opts = { brand: "Thrds", typeWords: productTypeWords(PRODUCT, "Jeans"), division: productDivision(PRODUCT) };

describe("product facts", () => {
  it("reads division and type from the name", () => {
    expect(productDivision(PRODUCT)).toBe("boys");
    expect(productTypeWords(PRODUCT, "Jeans")).toEqual(["jean"]);
  });
  it("builds non-brand seeds from the name", () => {
    expect(genericSeeds(PRODUCT, "Thrds", ["black"])).toEqual([
      "boys jeans",
      "stacked jeans",
      "ripped jeans",
      "boys stacked jeans",
    ]);
  });
});

describe("Gamal's numbers: THRDS Boys Stacked Ripped Jeans", () => {
  const seeds = [
    "Thrds", // the old bare-brand seed must never win
    "Thrds Jeans",
    "Thrds Stacked Jeans",
    "Thrds Boys Jeans",
    "mens stacked jeans",
    "youth stacked jeans",
    "boys stacked jeans",
    "stacked jeans for boys",
    ...genericSeeds(PRODUCT, "Thrds", ["black"]),
  ];
  const r = chooseFocusKeyword(seeds, planner, opts);
  const v = (k: string) => r.variations.find((x) => x.keyword.toLowerCase() === k.toLowerCase())!;

  it("(a) never picks the bare brand, even at 450,000", () => {
    expect(r.recommended.toLowerCase()).not.toBe("thrds");
    expect(v("Thrds").excluded).toBe("bare-brand");
  });

  it("picks the highest KNOWN volume that names the product type: stacked jeans 33,100", () => {
    expect(r.recommended).toBe("stacked jeans");
    expect(r.recommendedScore).toBe(33_100);
    expect(r.confidence).toBe("high");
    expect(r.variations[0].keyword).toBe("stacked jeans");
  });

  it("(b) Planner 'no data' stays unknown, never 0, never the winner", () => {
    expect(v("boys stacked jeans").noData).toBe(true);
    expect(v("stacked jeans for boys").noData).toBe(true);
    expect(v("boys jeans").noData).toBe(false);
    expect(v("boys jeans").monthlySearches).toBe(12_100);
  });

  it("an explicit Planner 0 is a known 0 (the thrds ... jeans terms)", () => {
    expect(v("Thrds Jeans").noData).toBe(false);
    expect(v("Thrds Jeans").monthlySearches).toBe(0);
  });

  it("another division's term is not used on a Boys product", () => {
    expect(v("mens stacked jeans").excluded).toBe("other-division");
  });

  it("youth (kids) terms stay allowed on a Boys product", () => {
    expect(v("youth stacked jeans").excluded).toBeUndefined();
  });
});

describe("close-variant guard", () => {
  it("a type-named keyword with numbers identical to another keyword is flagged", () => {
    const r = chooseFocusKeyword(
      ["thrds tee", "boys tee"],
      [
        { keyword: "thrds tee", monthlySearches: 9_900, competitionIndex: 3, lowTopPageBid: 1, highTopPageBid: 2 },
        { keyword: "threads tee", monthlySearches: 9_900, competitionIndex: 3, lowTopPageBid: 1, highTopPageBid: 2 },
        { keyword: "boys tee", monthlySearches: 1_000 },
      ],
      { brand: "Thrds", typeWords: ["tee"], division: "boys" },
    );
    expect(r.variations.find((x) => x.keyword === "thrds tee")).toMatchObject({ excluded: "merged-variant", mergedWith: "threads tee" });
    expect(r.recommended).toBe("boys tee");
    expect(r.confidence).toBe("medium");
  });

  // ChatDev R1 probes on 33e23e4: both members of a folded pair were marked.
  const BID = { competitionIndex: 100, lowTopPageBid: 410_000, highTopPageBid: 1_200_000 };

  it("P1: boys jeans / boy jeans fold together - ONE is kept and wins", () => {
    const r = chooseFocusKeyword(
      ["boys jeans", "boy jeans", "stacked jeans"],
      [
        { keyword: "boys jeans", monthlySearches: 40_500, ...BID },
        { keyword: "boy jeans", monthlySearches: 40_500, ...BID },
        { keyword: "stacked jeans", monthlySearches: 33_100, competitionIndex: 100 },
      ],
      opts,
    );
    expect(r.recommended).toBe("boys jeans");
    expect(r.recommendedScore).toBe(40_500);
    const v = (k: string) => r.variations.find((x) => x.keyword === k)!;
    expect(v("boys jeans").excluded).toBeUndefined();
    expect(v("boy jeans")).toMatchObject({ excluded: "merged-variant", mergedWith: "boys jeans" });
    expect(v("stacked jeans").excluded).toBeUndefined();
  });

  it("P2: different words with the same bucket (210 / 210) are NOT a merge", () => {
    const r = chooseFocusKeyword(
      ["boys ripped jeans", "boys stacked jeans"],
      [
        { keyword: "boys ripped jeans", monthlySearches: 210, competitionIndex: 0 },
        { keyword: "boys stacked jeans", monthlySearches: 210, competitionIndex: 0 },
      ],
      opts,
    );
    expect(r.variations.every((x) => x.excluded === undefined)).toBe(true);
    expect(r.recommended).toBe("boys ripped jeans"); // tie: the first seed
    expect(r.recommendedScore).toBe(210);
  });

  it("a brand-prefixed seed folded into the plain term keeps the plain term", () => {
    const r = chooseFocusKeyword(
      ["thrds stacked jeans", "stacked jeans"],
      [
        { keyword: "thrds stacked jeans", monthlySearches: 33_100, competitionIndex: 100 },
        { keyword: "stacked jeans", monthlySearches: 33_100, competitionIndex: 100 },
      ],
      opts,
    );
    expect(r.recommended).toBe("stacked jeans");
    expect(r.variations.find((x) => x.keyword === "thrds stacked jeans")).toMatchObject({
      excluded: "merged-variant",
      mergedWith: "stacked jeans",
    });
  });
});

describe("no data anywhere", () => {
  it("suggests the most specific type keyword with low confidence and a null score", () => {
    const r = chooseFocusKeyword(["Thrds", "boys stacked jeans"], [], opts);
    expect(r.recommended).toBe("boys stacked jeans");
    expect(r.recommendedScore).toBeNull();
    expect(r.confidence).toBe("low");
    expect(r.reason).toMatch(/no data/i);
  });

  it("returns no suggestion when nothing names the product type", () => {
    const r = chooseFocusKeyword(["Thrds"], [], opts);
    expect(r.recommended).toBe("");
    expect(r.recommendedScore).toBeNull();
  });
});

describe("C7 filterKeywordVariations", () => {
  it("keeps branded and non-brand terms, drops the bare brand and duplicates", async () => {
    const { filterKeywordVariations } = await import("../services/gemini-content.service");
    expect(
      filterKeywordVariations(["Thrds", "THRDS", "Thrds Stacked Jeans", "Boys Stacked Jeans", "boys stacked jeans", "Thrds's"], "Thrds"),
    ).toEqual(["Thrds Stacked Jeans", "Boys Stacked Jeans"]);
  });
});
