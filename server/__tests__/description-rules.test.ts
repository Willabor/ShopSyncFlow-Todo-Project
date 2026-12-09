import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FLAT_CAPTION,
  applyFlatNote,
  chartSaysFlat,
  checkDescription,
  cleanFitGuidance,
  describeDescriptionProblem,
} from "../../shared/description-rules";
import { descriptionContext, generateCheckedDescription } from "../services/description-check";
import { buildDescriptionPrompt } from "../services/gemini-content.service";

// The Thrds walkthrough product, as Content Studio sends it (manual mode: no feature list).
const OUR_DESCRIPTION =
  "<p>THRDS Boys Stacked Ripped Jeans (Black). A stacked denim jean from Thrds, with distressed rips, in youth sizes.</p>\n" +
  "<ul>\n<li>Colour: Black</li>\n<li>Finish: Ripped</li>\n<li>Style code: TDJ1080B</li>\n<li>Youth sizes 8 to 20</li>\n</ul>";
// Fit guidance the AI wrote into chart row ccd13ba5 (read-only DB read, 2026-12-09).
const CHART_FIT =
  "Source: Boys French Terry Stacked pant gr. spec.xlsx. THRDS Boys Stack Fit - Spec (Waimea factory sheet, 2023-03-07). All measurements flat in inches.";

const PARAMS = {
  productName: "Boys Stacked Ripped Jeans",
  selectedTitle: "Thrds Boys Ripped Stacked Jeans - Flare Fit - Black",
  targetKeyword: "stacked jeans",
  brand: "Thrds",
  category: "Jeans",
  productType: "Boys-Bottoms-Jeans",
  color: "Black",
  styleNumber: "TDJ1080B",
  keyFeatures: [],
  vendorDescription: OUR_DESCRIPTION,
  tone: "casual",
  sizeData: { fitGuidance: CHART_FIT, sizesAvailable: null },
  brandData: null,
  enrichedData: null,
};

const DESC_1637Z = readFileSync(join(__dirname, "fixtures", "description-casual-1637Z.html"), "utf8");

describe("the 16:37Z Casual description FAILS (Speedy's fixture)", () => {
  const codes = checkDescription(DESC_1637Z, descriptionContext(PARAMS));

  it("closing uses the old product name, not the selected title", () => {
    expect(codes).toContain("name:'stacked ripped jeans' instead of the title");
  });
  it("invented care, fabric, pockets, flexible fit, sizing claim and factory source", () => {
    expect(codes).toContain("care:'machine wash' not in our data");
    expect(codes).toContain("fabric:'cotton' not in our data");
    expect(codes).toContain("feature:'pockets' not in our data");
    expect(codes).toContain("feature:'flexible' not in our data");
    expect(codes).toContain("fit:'true to youth' not in our data");
    expect(codes).toContain("source:'factory' not in our data");
  });
  it("About the Brand without brand data", () => {
    expect(codes).toContain("brand:section without brand data");
  });
  it("denim is OUR data (the product's own description says 'stacked denim jean')", () => {
    expect(codes.some((c) => c.startsWith("fabric:'denim'"))).toBe(false);
  });
  it("the focus keyword itself is fine (in the title, first paragraph)", () => {
    expect(codes.some((c) => c.startsWith("keyword:"))).toBe(false);
  });
  it("reads in plain words", () => {
    expect(describeDescriptionProblem("care:'machine wash' not in our data")).toBe("Invented care: 'machine wash' not in our data");
    expect(describeDescriptionProblem("name:'stacked ripped jeans' instead of the title")).toBe(
      "Uses the product name 'stacked ripped jeans' instead of the selected title"
    );
  });
});

describe("a description written only from our data PASSES", () => {
  const good = `<p>The <strong>Thrds Boys Ripped Stacked Jeans - Flare Fit - Black</strong> give you a stacked look with distressed rips.</p>
<h2>Product Features</h2>
<ul><li><strong>Distressed Rips:</strong> Ripped details stand out.</li><li><strong>Stacked Hem:</strong> Extra length bunches at the ankle.</li></ul>
<h2>Size &amp; Fit</h2><ul><li><strong>Available Sizes:</strong> Youth sizes 8 to 20</li></ul>
<details><summary>View Size Chart</summary><table><tr><th>Size</th><th>Drawcord length</th></tr></table></details>
<h2>Product Details</h2><ul><li><strong>Style Number:</strong> TDJ1080B</li><li><strong>Color:</strong> Black</li></ul>
<p>The <strong>Thrds Boys Ripped Stacked Jeans - Flare Fit - Black</strong> keep your stacked jeans look sharp.</p>`;

  it("no problems (the chart table's 'Drawcord' column is data, not prose)", () => {
    expect(checkDescription(good, descriptionContext(PARAMS))).toEqual([]);
  });

  it("with no feature data, 'Deep Pockets' and 'Flexible Fit' are flagged", () => {
    const padded = good.replace("</ul>", "<li><strong>Deep Pockets:</strong> Hold your phone.</li><li><strong>Flexible Fit:</strong> Moves with you.</li></ul>");
    const codes = checkDescription(padded, descriptionContext(PARAMS));
    expect(codes).toContain("feature:'pockets' not in our data");
    expect(codes).toContain("feature:'flexible' not in our data");
  });

  it("pockets ARE fine when our feature data has them", () => {
    const withPockets = good.replace("</ul>", "<li><strong>Five Pockets:</strong> Classic layout.</li></ul>");
    expect(checkDescription(withPockets, descriptionContext({ ...PARAMS, keyFeatures: ["5-pocket styling"] }))).toEqual([]);
  });

  it("keyword missing from the first paragraph is flagged", () => {
    const noKwFirst = good
      .replace("<p>The <strong>Thrds Boys Ripped Stacked Jeans - Flare Fit - Black</strong> give you a stacked look", "<p>These give you a look");
    const codes = checkDescription(noKwFirst, descriptionContext(PARAMS));
    expect(codes).toContain("keyword:'stacked jeans' not in first paragraph");
  });
});

describe("ChatDev D-R1: the selected title is AI text, not our data", () => {
  const noDenimData = { ...PARAMS, vendorDescription: "<p>Thrds boys jeans with distressed rips.</p>" };
  const desc = "<p>The <strong>Thrds Boys Ripped Stacked Denim Jeans - Black</strong> are stacked jeans in cotton denim.</p>";

  it("an invented fact in the title does not make it data for the description", () => {
    const codes = checkDescription(desc, descriptionContext({ ...noDenimData, selectedTitle: "Thrds Boys Ripped Stacked Denim Jeans - Black" }));
    expect(codes).toContain("fabric:'cotton' not in our data");
    expect(codes).toContain("fabric:'denim' not in our data");
  });

  it("same result with a title without 'Denim'", () => {
    const codes = checkDescription(desc, descriptionContext({ ...noDenimData, selectedTitle: "Thrds Boys Ripped Stacked Jeans - Black" }));
    expect(codes).toContain("fabric:'cotton' not in our data");
    expect(codes).toContain("fabric:'denim' not in our data");
  });
});

describe("fit guidance: no source text; flat goes to the table", () => {
  it("the ccd13ba5 text leaves no customer fit sentence, but says flat", () => {
    expect(cleanFitGuidance(CHART_FIT)).toEqual({ fit: "", measuredFlat: true });
  });
  it("a real fit sentence is kept", () => {
    expect(cleanFitGuidance("Runs true to size. Source: chart.pdf.")).toEqual({ fit: "Runs true to size.", measuredFlat: false });
  });
  it("chartSaysFlat reads fit guidance or the table", () => {
    expect(chartSaysFlat(CHART_FIT)).toBe(true);
    expect(chartSaysFlat("Uploaded manually and analyzed by AI", "<table><tr><th>Waist</th></tr></table>")).toBe(false);
  });
});

describe("applyFlatNote", () => {
  const cols = `<table class="size-chart-table">
  <thead><tr><th>Size</th><th>Waist along top (inches)</th><th>Hip (6"from top of wb) (inches)</th><th>Inseam (inches)</th></tr></thead>
  <tbody><tr><td>8</td><td>11.75</td><td>15.5</td><td>27</td></tr></tbody>
</table>`;

  it("caption + '(flat)' on waist and hip headers; numbers unchanged with the switch OFF", () => {
    const out = applyFlatNote(cols);
    expect(out).toContain(`<caption>${FLAT_CAPTION}</caption>`);
    expect(out).toContain("<th>Waist along top (flat) (inches)</th>");
    expect(out).toContain('<th>Hip (6"from top of wb) (flat) (inches)</th>');
    expect(out).toContain("<th>Inseam (inches)</th>");
    expect(out).toContain("<td>11.75</td>");
    expect(out).not.toContain("full");
  });

  it("switch ON: full (x2) next to waist and hip only", () => {
    const out = applyFlatNote(cols, { showFull: true });
    expect(out).toContain("<td>11.75 (full 23.5)</td>");
    expect(out).toContain("<td>15.5 (full 31)</td>");
    expect(out).toContain("<td>27</td>");
  });

  it("row layout: the waist row label gets '(flat)'", () => {
    const rows = `<table><tr><th>Size</th><th>8</th><th>10</th></tr><tr><td>Waist</td><td>11.75</td><td>12.25</td></tr><tr><td>Inseam</td><td>27</td><td>28</td></tr></table>`;
    const out = applyFlatNote(rows, { showFull: true });
    expect(out).toContain("<td>Waist (flat)</td>");
    expect(out).toContain("<td>11.75 (full 23.5)</td>");
    expect(out).toContain("<td>27</td>");
  });
});

describe("description prompt: only our data", () => {
  const p = buildDescriptionPrompt(PARAMS as any);

  it("no fact-looking examples and no word minimum", () => {
    for (const bad of ["Machine wash cold", "100% polyester", "known for", "MINIMUM: 300", "Premium Cotton", "True to size, select", "at least 4-5"]) {
      expect(p).not.toContain(bad);
    }
  });
  it("no brand section without brand data; no fit advice without fit data", () => {
    expect(p).toContain("NO About the Brand section");
    expect(p).toContain("write NO fit or sizing advice");
  });
  it("the chart's source/factory text never reaches the AI", () => {
    expect(p).not.toMatch(/Waimea|xlsx|factory sheet/);
  });
  it("the closing names the selected title, never the product name", () => {
    expect(p).toContain(`Name the product as "${PARAMS.selectedTitle}"`);
    expect(p).toContain(`Never call the product "${PARAMS.productName}"`);
  });
  it("photo: never fabric, pockets or fit from the image", () => {
    const withImage = buildDescriptionPrompt({ ...PARAMS, imageUrl: "https://x/y.jpg" } as any);
    expect(withImage).toContain("You must NEVER take these from a photo");
    expect(withImage).toMatch(/Pockets, closures/);
  });
  it("material and care are used exactly when we have them", () => {
    const q = buildDescriptionPrompt({ ...PARAMS, material: "98% cotton, 2% elastane", careInstructions: "Wash inside out" } as any);
    expect(q).toContain('Use exactly: "98% cotton, 2% elastane"');
    expect(q).toContain('Use exactly: "Wash inside out"');
  });
});

describe("generateCheckedDescription", () => {
  it("retries once with the problems and keeps the better attempt", async () => {
    const fixed = DESC_1637Z
      .replace(/<h2>About the Brand<\/h2>[\s\S]*?<\/p>/, "")
      .replace(/Deep pockets[^.]*\./, "")
      .replace(/<li><strong>Deep Pockets[\s\S]*?<\/li>/, "")
      .replace(/<li><strong>Flexible Fit[\s\S]*?<\/li>/, "")
      .replace(/<li><strong>Fit Style[\s\S]*?<\/li>/, "")
      .replace(/<li><strong>Sizing Guide[\s\S]*?<\/li>/, "")
      .replace(/<li><strong>Fabric[\s\S]*?<\/li>/, "")
      .replace(/<li><strong>Care Instructions[\s\S]*?<\/li>/, "")
      .replace("Thrds Boys Stacked Ripped Jeans</strong>", "Thrds Boys Ripped Stacked Jeans - Flare Fit - Black</strong>");
    const generate = vi.fn().mockResolvedValueOnce(DESC_1637Z).mockResolvedValueOnce(fixed);
    const r = await generateCheckedDescription(PARAMS, generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1][0].retryFeedback).toContain("care:'machine wash' not in our data");
    expect(r.description).toBe(fixed);
    expect(r.descriptionProblems).toEqual([]);
  });

  it("still failing after the retry: returned WITH its problems, never silently", async () => {
    const generate = vi.fn().mockResolvedValue(DESC_1637Z);
    const r = await generateCheckedDescription(PARAMS, generate);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(r.descriptionProblems.length).toBeGreaterThan(0);
  });

  it("no focus keyword: one notice, no retry for it", async () => {
    const ok = "<p>The <strong>Thrds Boys Ripped Stacked Jeans - Flare Fit - Black</strong> with distressed rips.</p>";
    const generate = vi.fn().mockResolvedValue(ok);
    const r = await generateCheckedDescription({ ...PARAMS, targetKeyword: "" }, generate);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(r.notice).toMatch(/Set a Focus Keyword first/);
    expect(r.descriptionProblems).toEqual([]);
  });
});

describe("ChatDev F4: the matched fact itself must be in our data", () => {
  const ctx = (dataText: string) => ({ focusKeyword: "stacked jeans", dataText, hasBrandData: false });
  const html = (s: string) => `<p>These stacked jeans ${s}.</p>`;
  const flagged = (text: string, data: string) => checkDescription(html(text), ctx(data)).filter((c) => !c.startsWith("keyword"));

  it("'button fly' does not pass on data 'zip fly'", () => {
    expect(flagged("have a button fly", "zip fly closure")).toEqual(["feature:'button fly' not in our data"]);
  });
  it("'dry clean only' does not pass on data 'machine wash'", () => {
    expect(flagged("are dry clean only", "machine wash cold")).toEqual(["care:'dry clean' not in our data"]);
  });
  it("'runs small' does not pass on data 'true to size'", () => {
    expect(flagged("runs small", "fits true to size")).toEqual(["fit:'runs small' not in our data"]);
  });
  it("true synonyms still pass: spandex/elastane, zipper/zip, pockets/pocket", () => {
    expect(flagged("have elastane, a zipper and two pockets", "98% cotton 2% spandex, zip fly, 5 pocket")).toEqual([]);
  });
  it("two facts of one group: each is checked, not only the first", () => {
    expect(flagged("are machine wash and dry clean", "machine wash cold")).toEqual(["care:'dry clean' not in our data"]);
  });
});
