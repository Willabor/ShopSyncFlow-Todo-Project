/** Speedy's ruling: ONE meta description max everywhere - 160 (house cap, not a Google rule). */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SEO_DESCRIPTION_MAX } from "@shared/seo-gate";
import { analyzeContent } from "@/utils/yoast-analyzer";

describe("meta description max", () => {
  it("the gate says 160", () => expect(SEO_DESCRIPTION_MAX).toBe(160));

  it("the analyzer: 158 and 160 are green, 161 is red", async () => {
    const at = async (n: number) =>
      (await analyzeContent({ title: "t", metaDescription: "x".repeat(n), description: "", keyword: "k" })).checks.find((c) => c.id === "meta-length")!.score;
    expect(await at(158)).toBe("green");
    expect(await at(160)).toBe("green");
    expect(await at(161)).toBe("red");
  });

  it("no 155/156 left in the counter, analyzer, collection page or prompts", () => {
    for (const f of [
      "client/src/pages/content-studio.tsx",
      "client/src/pages/collection-edit.tsx",
      "client/src/utils/yoast-analyzer.ts",
      "server/services/meta-tags-generator.ts",
      "server/services/gemini-content.service.ts",
    ]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\b(155|156)\b/);
    }
  });
});
