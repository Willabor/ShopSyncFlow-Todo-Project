/** Yoast panel (Speedy, 2026-12-09): exact phrase, no word minimum, no density push. */
import { describe, it, expect } from "vitest";
import { analyzeContent } from "@/utils/yoast-analyzer";

const base = {
  title: "Thrds Boys Ripped Stacked Jeans - Flare Fit - Black",
  metaDescription: "Thrds boys ripped stacked jeans in black with a flare fit.",
  description: "<p>These boys stacked jeans from Thrds have a flare fit.</p>",
  keyword: "stacked jeans",
  slug: "thrds-boys-stacked-ripped-jeans-black",
};
const check = async (id: string, p = {}) => (await analyzeContent({ ...base, ...p })).checks.find(c => c.id === id)!;

describe("Yoast exact phrase", () => {
  it("ec8edfa1's handle has 'stacked-ripped-jeans': NOT the exact phrase 'stacked jeans'", async () => {
    const c = await check("keyword-in-slug");
    expect(c.score).not.toBe("green");
  });
  it("a handle with the phrase back to back is green", async () => {
    expect((await check("keyword-in-slug", { slug: "thrds-boys-stacked-jeans-black" })).score).toBe("green");
  });
  it("'Ripped Stacked Jeans' title contains 'stacked jeans' word for word -> green", async () => {
    expect((await check("keyword-in-title")).score).toBe("green");
  });
  it("words present in another order are red, with an exact-phrase hint", async () => {
    const c = await check("keyword-in-title", { title: "Thrds Boys Jeans Stacked - Black" });
    expect(c.score).toBe("red");
    expect(c.text).toMatch(/not as the exact phrase/);
  });
  it("meta and intro use the exact phrase too", async () => {
    expect((await check("keyword-in-meta", { metaDescription: "Jeans that are stacked, for boys." })).score).toBe("red");
    expect((await check("keyword-in-intro")).score).toBe("green");
  });
});

describe("no word minimum, no density push (products)", () => {
  it("a 12-word description is not asked for 300 words", async () => {
    const c = await check("content-length");
    expect(c.score).toBe("green");
    expect(c.text).not.toMatch(/300|Add \d+/);
  });
  it("keyword used once is green; never 'use it N more times'", async () => {
    const c = await check("keyword-density", { description: `<p>stacked jeans ${"word ".repeat(400)}</p>` });
    expect(c.score).toBe("green");
    expect(c.text).not.toMatch(/more times/);
  });
  it("over-use still warns", async () => {
    const c = await check("keyword-density", { description: "<p>stacked jeans stacked jeans stacked jeans</p>" });
    expect(c.score).toBe("orange");
  });
  it("collections keep their 25-word guide", async () => {
    expect((await check("content-length", { contentType: "collection" })).score).not.toBe("green");
  });
});

describe("entities (ChatDev should-fix)", () => {
  it("'men&#39;s jeans' in the description counts as the keyword", async () => {
    const r = await analyzeContent({ ...base, keyword: "men's jeans", description: "<p>Our men&#39;s jeans are black.</p>" });
    expect(r.checks.find(c => c.id === "keyword-in-intro")!.score).toBe("green");
  });
});
