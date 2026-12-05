/**
 * One setting for the Gemini model (GEMINI_DEFAULT_MODEL), default
 * gemini-3.5-flash-lite. The grep test fails if a direct Gemini call gets a
 * hard-coded model name again.
 */
import { describe, it, expect, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { geminiModel, GEMINI_FALLBACK_MODEL } from "../services/ai/gemini-model";
import { createGeminiProvider } from "../services/ai/providers/gemini-provider";

const saved = { model: process.env.GEMINI_DEFAULT_MODEL, key: process.env.GEMINI_API_KEY };
afterEach(() => {
  for (const [k, v] of [["GEMINI_DEFAULT_MODEL", saved.model], ["GEMINI_API_KEY", saved.key]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

describe("Gemini model setting", () => {
  it("defaults to gemini-3.5-flash-lite (where Google routes the retired 2.5-flash)", () => {
    delete process.env.GEMINI_DEFAULT_MODEL;
    expect(GEMINI_FALLBACK_MODEL).toBe("gemini-3.5-flash-lite");
    expect(geminiModel()).toBe("gemini-3.5-flash-lite");
    process.env.GEMINI_DEFAULT_MODEL = "   ";
    expect(geminiModel()).toBe("gemini-3.5-flash-lite");
  });

  it("GEMINI_DEFAULT_MODEL chooses the model, read at call time, for direct calls and the provider", () => {
    process.env.GEMINI_DEFAULT_MODEL = "gemini-2.5-flash-lite";
    expect(geminiModel()).toBe("gemini-2.5-flash-lite");
    process.env.GEMINI_API_KEY = "test-key-not-real";
    expect(createGeminiProvider().getDefaultModel()).toBe("gemini-2.5-flash-lite");
    delete process.env.GEMINI_DEFAULT_MODEL;
    expect(createGeminiProvider().getDefaultModel()).toBe("gemini-3.5-flash-lite");
  });

  it("no direct Gemini call has a hard-coded model name", () => {
    const root = join(__dirname, "../..");
    // the model list and price table name models on purpose; OpenRouter slugs ("google/...") are a different API
    const allowed = new Set([
      "server/services/ai/gemini-model.ts",
      "server/services/ai/providers/gemini-provider.ts",
      "server/services/ai/ai-client-factory.ts",
    ]);
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      if (["node_modules", "__tests__", "dist", "uploads"].includes(n)) return [];
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|mjs|js)$/.test(n) ? [p] : [];
    });
    const offenders: string[] = [];
    for (const file of [...walk(join(root, "server")), ...walk(join(root, "shared"))]) {
      const rel = relative(root, file).split("\\").join("/");
      if (allowed.has(rel)) continue;
      readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
        const code = /^\s*(\/\/|\*)/.test(line) ? "" : line.replace(/(?<!:)\/\/.*$/, ""); // drop comments
        if (/(?<![\/\w-])["'`]gemini-\d[\w.-]*["'`]/.test(code)) offenders.push(`${rel}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
