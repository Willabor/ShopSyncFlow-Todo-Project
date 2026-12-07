import { describe, it, expect, vi } from "vitest";
import {
  generateMetaTagsWithRules, buildMetaPrompt, parseMetaResponse, cutAtWord, titleCaseKeepCodes,
} from "../services/meta-tags-generator";
import { checkSeoField } from "@shared/seo-gate";

const req = {
  productName: "Speedway SS Tee Voilet",          // supplier name with a typo
  selectedTitle: "Smoke Rise Men Speedway SS Tee Violet",
  brand: "Smoke Rise",
  color: "Violet",
  category: "T-Shirts",
  targetKeyword: "Smoke Rise Speedway Tee",
  vendorDescription: "A slim fit short sleeve tee with a speedway graphic.",
};

const reply = (titles: string[], description?: string) =>
  titles.map((t, i) => `META_TITLE_${i + 1}: ${t}`).join("\n") + (description ? `\nMETA_DESCRIPTION: ${description}` : "");

const good = [
  "Smoke Rise Men Speedway SS Tee - Slim Fit - Violet",
  "Smoke Rise Speedway SS Tee with Graphic - Violet",
  "Smoke Rise Men Speedway SS Graphic Tee in Violet",
  "Smoke Rise Speedway Short Sleeve Tee - Violet",
  "Smoke Rise Men Speedway Slim Fit SS Tee - Violet",
];
const goodDescription = "The Smoke Rise Speedway Tee is a slim fit short sleeve tee in violet with a speedway graphic on the front.";

describe("meta tags generator (D1)", () => {
  it("accepts only values that pass the SEO gate, and regenerates with the reasons", async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(reply([
        "Smoke Rise Men Speedway SS Tee - Premium Slim Fit - Violet",   // promo
        "Smoke Rise Speedway SS Tee | Shop Now",                        // cta
        good[0],
      ], "Shop now! The Smoke Rise Speedway Tee in violet."))
      .mockResolvedValueOnce(reply(good.slice(1), goodDescription));
    const out = await generateMetaTagsWithRules(req, complete);
    expect(out.metaTitles).toEqual(good);
    expect(out.metaDescription).toBe(goodDescription);
    expect(out.warnings).toEqual([]);
    for (const t of out.metaTitles) expect(checkSeoField("title", t, { productId: "x", title: req.selectedTitle, vendor: req.brand })).toEqual([]);
    const second = complete.mock.calls[1][0] as string;
    expect(second).toContain("rejected last time");
    expect(second).toContain("promo:'Premium'");
    expect(second).toContain("cta:'Shop Now'");
    expect(second).toContain("META_TITLE_4");      // asks only for the 4 still needed
    expect(second).not.toContain("META_TITLE_5");
  });

  it("never pads and never cuts while a passing title exists", async () => {
    const tooLong = "Smoke Rise Men Speedway Short Sleeve Graphic Tee - Slim Fit - Violet";
    const complete = vi.fn().mockResolvedValue(reply([tooLong, good[0]], goodDescription));
    const out = await generateMetaTagsWithRules(req, complete);
    expect(out.metaTitles).toEqual([good[0]]);
    expect(out.metaTitles.some((t) => t.startsWith("Smoke Rise Men Speedway Short Sleeve Graphic"))).toBe(false);
  });

  it("only as a last resort, cuts a too-long title at the last whole word, with a warning", async () => {
    const tooLong = "Smoke Rise Men Speedway Short Sleeve Graphic Tee - Slim Fit - Violet";
    const complete = vi.fn().mockResolvedValue(reply([tooLong], goodDescription));
    const out = await generateMetaTagsWithRules(req, complete);
    expect(complete).toHaveBeenCalledTimes(3);
    expect(out.metaTitles).toEqual(["Smoke Rise Men Speedway Short Sleeve Graphic Tee - Slim Fit"]);
    expect(out.warnings[0]).toMatch(/shortened at the last whole word/);
  });

  it("fails clearly when no title can meet the rules", async () => {
    const complete = vi.fn().mockResolvedValue(reply(["BEST Smoke Rise Tee Ever!"], goodDescription));
    await expect(generateMetaTagsWithRules(req, complete)).rejects.toThrow(/could not write a meta title/);
  });

  it("warns (does not invent) when no description passes", async () => {
    const complete = vi.fn().mockResolvedValue(reply(good, "Get yours today! Best tee ever."));
    const out = await generateMetaTagsWithRules(req, complete);
    expect(out.metaDescription).toBe("");
    expect(out.warnings.join(" ")).toMatch(/Please write one by hand/);
  });

  it("the prompt is built from the chosen title, keeps codes, and has no padding or promo examples", () => {
    const p = buildMetaPrompt(req, 5, true, []);
    expect(p).toContain('Product title (correct spelling; base every meta title on it): "Smoke Rise Men Speedway SS Tee Violet"');
    expect(p).toContain('Supplier name (may contain typos');
    expect(p).not.toMatch(/ADD more descriptive words|"Premium", "Stylish"|Exclusive|Ultimate|call-to-action \(Shop/);
    expect(p).toContain("Not allowed anywhere: promotional words");
  });
});

describe("helpers", () => {
  it("titleCaseKeepCodes keeps codes and abbreviations; fixes an all-caps name", () => {
    expect(titleCaseKeepCodes("Fine China Part Deux DLXSV Backpack")).toBe("Fine China Part Deux DLXSV Backpack");
    expect(titleCaseKeepCodes("New Era 5950 NEYYAN fitted cap")).toBe("New Era 5950 NEYYAN Fitted Cap");
    expect(titleCaseKeepCodes("SPEEDWAY SS TEE VIOLET")).toBe("Speedway SS Tee Violet");
    expect(titleCaseKeepCodes("JEANS 34X32 XL")).toBe("Jeans 34X32 XL");
  });

  it("cutAtWord shortens at a word boundary and drops dangling separators", () => {
    expect(cutAtWord("Smoke Rise Men Speedway Tee - Slim Fit - Violet", 40)).toBe("Smoke Rise Men Speedway Tee - Slim Fit");
    expect(cutAtWord("Short title", 60)).toBe("Short title");
    expect(cutAtWord("Smoke Rise Men Speedway Tee - Slim", 29)).toBe("Smoke Rise Men Speedway Tee");
  });

  it("parseMetaResponse reads titles and description, stripping quotes", () => {
    expect(parseMetaResponse(`META_TITLE_1: "A Title"\nMETA_TITLE_2: B Title\nMETA_DESCRIPTION: The text.`))
      .toEqual({ titles: ["A Title", "B Title"], description: "The text." });
  });
});
