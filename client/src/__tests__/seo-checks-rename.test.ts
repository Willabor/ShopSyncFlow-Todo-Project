/** Willabor, 2026-12-09: "rename it" - the panel is our own code, not Yoast. */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";

describe("SEO checks rename", () => {
  it("no visible 'Yoast' label left on the pages", () => {
    for (const f of ["client/src/pages/content-studio.tsx", "client/src/pages/product-edit.tsx", "client/src/pages/collection-edit.tsx"]) {
      const visible = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*|import )/.test(l) && !/useYoastAnalysis|YoastAnalysisResult|yoastResult|analyzingYoast|yoast-analyzer/.test(l));
      expect(visible.filter((l) => /yoast/i.test(l)), f).toEqual([]);
    }
  });
  it("the analyzer header no longer claims Yoast / Yoast Premium", () => {
    const head = readFileSync("client/src/utils/yoast-analyzer.ts", "utf8").slice(0, 800);
    expect(head).not.toMatch(/like Yoast Premium|YoastSEO Content Analyzer/);
    expect(head).toMatch(/does NOT use Yoast/);
  });
  it("the unused endpoint, its service and the yoastseo dependency are gone", () => {
    expect(readFileSync("server/routes/ai-content.routes.ts", "utf8")).not.toContain("/api/ai/analyze-content");
    expect(existsSync("server/services/yoast-analysis.service.ts")).toBe(false);
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty("yoastseo");
  });
});
