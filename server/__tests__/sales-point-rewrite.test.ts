import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  rewriteSalesPoint, findNewFacts, buildRewritePrompt, parseRewriteResponse, stripEndingFullStop, REWRITE_MAX_ATTEMPTS, type RewriteInput,
} from "@shared/sales-point-rewrite";
import { parseCsv } from "../../scripts/lib/sales-point-csv";

const row = (oldText: string, extra: Partial<RewriteInput> = {}): RewriteInput => ({
  productId: "1", key: "custom_sales_point_1", vendor: "Jordan Craig",
  title: "Jordan Craig Men Stacked Jeans Jet Black", oldText, allowedCaps: [], ...extra,
});

describe("fact guard", () => {
  const old = "STACKED FIT - these jeans have a stacked leg and a zip fly. 98% cotton 2% spandex. Machine wash cold.";
  const src = [old, "Jordan Craig Men Stacked Jeans Jet Black", "Jordan Craig"];

  it("passes a rewrite that only reorders the old facts", () => {
    expect(findNewFacts("Stacked Fit: Jeans with a stacked leg and a zip fly in Jet Black", src)).toEqual([]);
  });

  it("flags invented materials, features, numbers and names", () => {
    const facts = findNewFacts("Stretch Denim: Soft stretch denim jeans with 5 pockets that pair with Nike sneakers", src);
    expect(facts).toEqual(expect.arrayContaining([
      { rule: "number", match: "5" },
      { rule: "name", match: "Nike" },
      { rule: "material", match: "denim" },
      { rule: "feature", match: "pocket" },
    ]));
    // "stretch" is not invented: the old text says spandex, not stretch -> still flagged
    expect(facts).toContainEqual({ rule: "feature", match: "stretch" });
  });

  it("does not treat header words or the first word as names, and ignores hyphen/space and punctuation", () => {
    expect(findNewFacts("Water Resistant: Shell is water-resistant", ["A water resistant shell."])).toEqual([]);
    expect(findNewFacts("Clean Look: Matches the pants.", ["Clean look that matches the pants."])).toEqual([]);
  });

  it("codes that start with a digit (3D, 5XL, 42W) are not names; text equal to the old text has no new facts", () => {
    const old = "3D Patch Detail: Bold 3D patch joggers in sizes 30W through 42W and small to 5XL";
    expect(findNewFacts(old, [old])).toEqual([]);
    expect(findNewFacts("Patch Detail: Joggers with a 4D patch", [old])).toEqual([{ rule: "number", match: "4" }]);
  });

  it("singular/plural of a source word is not a new name (T-shirt vs T-Shirts)", () => {
    const src = ["Rawyalty Men Smiley Drip Puff Print Crew Neck T-Shirts (White)"];
    expect(findNewFacts("Crew Neck Tee: Rawyalty crew neck T-shirt in white", src)).toEqual([]);
    expect(findNewFacts("Puff Print: Raised Smiley Drips on the front", src)).toEqual([]);
    expect(findNewFacts("Puff Print: A Smiley print by Nike", src)).toEqual([{ rule: "name", match: "Nike" }]);
  });

  it("allowed_caps names are not new facts", () => {
    expect(findNewFacts("Tribute Tee: A tee that honors DMX", ["A DMX tribute tee"], ["DMX"])).toEqual([]);
  });
});

describe("rewriteSalesPoint", () => {
  it("does not call the model when the old text already passes, or is empty", async () => {
    const complete = vi.fn();
    const kept = await rewriteSalesPoint(row("Stacked Fit: Jeans with a stacked leg and a zip fly"), complete);
    expect(kept).toMatchObject({ flag: "kept", pass: true, attempts: 0, newText: "Stacked Fit: Jeans with a stacked leg and a zip fly" });
    const empty = await rewriteSalesPoint(row("   "), complete);
    expect(empty).toMatchObject({ flag: "empty_old", pass: false, newText: "" });
    expect(complete).not.toHaveBeenCalled();
  });

  it("kept rows lose ONE ending full stop (house style, no AI); an ellipsis is left alone", async () => {
    const complete = vi.fn();
    const r = await rewriteSalesPoint(row("Stacked Fit: Jeans with a stacked leg and a zip fly."), complete);
    expect(r).toMatchObject({ flag: "kept", pass: true, attempts: 0, newText: "Stacked Fit: Jeans with a stacked leg and a zip fly" });
    expect(r.warnings).toContain("ending full stop removed (house style)");
    const untouched = await rewriteSalesPoint(row("Stacked Fit: Jeans with a stacked leg and a zip fly"), complete);
    expect(untouched.warnings).not.toContain("ending full stop removed (house style)");
    expect(complete).not.toHaveBeenCalled();
    expect(stripEndingFullStop("Stacked Fit: More to come...")).toBe("Stacked Fit: More to come...");
    expect(stripEndingFullStop("Sizes: 8 through 16.")).toBe("Sizes: 8 through 16");
    expect(stripEndingFullStop("Fit: Sized in the U.S.")).toBe("Fit: Sized in the U.S."); // abbreviation keeps its dot
    expect(stripEndingFullStop("Made Here: Cut and sewn in L.A. by hand.")).toBe("Made Here: Cut and sewn in L.A. by hand");
  });

  it("rejects a candidate that adds a fact, tells the model, and accepts a clean retry", async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce("Stacked Fit: Stretch denim jeans with a stacked leg and a zip fly")
      .mockResolvedValueOnce("Stacked Fit: Jeans with a stacked leg and a zip fly.");
    const r = await rewriteSalesPoint(row("STACKED FIT - jeans with a stacked leg and a zip fly. 98% cotton. Machine wash cold."), complete);
    expect(r).toMatchObject({ flag: "", pass: true, attempts: 2, newText: "Stacked Fit: Jeans with a stacked leg and a zip fly" });
    expect(r.rejectedFacts.map((f) => f.match)).toEqual(expect.arrayContaining(["stretch", "denim"]));
    expect(complete.mock.calls[1][0]).toContain(`adds "denim", which the old text does not say`);
  });

  it("never forces: after 3 failing tries new_text is empty and the last candidate is kept for reading", async () => {
    const complete = vi.fn().mockResolvedValue("Best Jeans Ever: The BEST stacked jeans");
    const r = await rewriteSalesPoint(row("STACKED FIT - stacked jeans"), complete);
    expect(complete).toHaveBeenCalledTimes(REWRITE_MAX_ATTEMPTS);
    expect(r).toMatchObject({ flag: "failed_rules", pass: false, newText: "", lastCandidate: "Best Jeans Ever: The BEST stacked jeans" });
    expect(r.failedRules.join(" ")).toMatch(/promotional word/);
  });

  it("a candidate that passes the rules but keeps adding a fact ends as new_fact, not written", async () => {
    const complete = vi.fn().mockResolvedValue("Stacked Fit: Stacked jeans with 5 pockets");
    const r = await rewriteSalesPoint(row("STACKED FIT - stacked jeans"), complete);
    expect(r).toMatchObject({ flag: "new_fact", pass: false, newText: "", failedRules: [] });
    expect(r.newFacts).toEqual(expect.arrayContaining([{ rule: "number", match: "5" }]));
  });

  it("NONE (only fabric % / care in the old text) -> nothing_left", async () => {
    const r = await rewriteSalesPoint(row("98% cotton 2% spandex. Machine wash cold."), vi.fn().mockResolvedValue("NONE"));
    expect(r).toMatchObject({ flag: "nothing_left", newText: "", attempts: 1 });
  });

  it("prompt carries the old text and the rules; parse never shortens", () => {
    const p = buildRewritePrompt(row("STACKED FIT - stacked jeans"), [{ text: "X: y", problems: ["too long"] }]);
    expect(p).toContain("Old sales point: STACKED FIT - stacked jeans");
    expect(p).toContain("Keep ONLY the facts in the old sales point");
    expect(p).toContain(`- "X: y" -> too long`);
    const long = "A".repeat(300);
    expect(parseRewriteResponse(`"${long}"`)).toBe(long);
    expect(parseRewriteResponse("Rewritten: Stacked Fit: Jeans.\nextra")).toBe("Stacked Fit: Jeans");
    expect(parseRewriteResponse("```\nNONE\n```")).toBeNull();
  });
});

// CLI tests spawn several node processes: slow on Windows (11.8 s seen), so not vitest's 10 s default
const CLI_TIMEOUT_MS = 60_000;

describe("rewrite-sales-points CLI (--offline, no AI, no network)", () => {
  const root = join(__dirname, "../..");
  const run = (input: string, out: string, extra: string[] = []) =>
    execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/rewrite-sales-points.ts"), input, out, "--offline", ...extra],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GEMINI_API_KEY: "" } }).toString();

  it("writes the full column set, keeps passing rows, flags the rest, resumes, and writes a summary", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-rw-"));
    const input = join(dir, "in.csv");
    const out = join(dir, "out.csv");
    writeFileSync(input, [
      "product_id,key,vendor,title,old_text,allowed_caps",
      `1,custom_sales_point_1,Jordan Craig,Stacked Jeans,"Stacked Fit: Jeans with a stacked leg",`,
      `1,custom_sales_point_2,Jordan Craig,Stacked Jeans,"STACKED FIT - stacked jeans",`,
      `2,custom_sales_point_1,Nexus,DMX Tee,"Tribute Tee: Honors DMX",DMX`,
      `2,custom_sales_point_2,Nexus,DMX Tee,"",`,
    ].join("\n"));
    run(input, out, ["--limit", "2"]);
    expect(parseCsv(readFileSync(out, "utf8")).length).toBe(3); // header + 2
    run(input, out); // resume: only the other 2
    const [header, ...rows] = parseCsv(readFileSync(out, "utf8"));
    expect(header).toEqual(["product_id", "key", "vendor", "title", "old_text", "new_text", "old_length", "new_length", "pass",
      "failed_rules", "warnings", "new_facts", "attempts", "flag", "last_candidate", "allowed_caps"]);
    expect(rows.length).toBe(4);
    const by = (id: string, key: string) => Object.fromEntries(header.map((h, i) => [h, rows.find((r) => r[0] === id && r[1] === key)![i]]));
    expect(by("1", "custom_sales_point_1")).toMatchObject({ flag: "kept", pass: "yes", old_length: "37", new_length: "37" });
    expect(by("1", "custom_sales_point_2")).toMatchObject({ flag: "failed_rules", pass: "no", new_text: "", attempts: "3" });
    expect(by("2", "custom_sales_point_1")).toMatchObject({ flag: "kept", allowed_caps: "DMX" });
    expect(by("2", "custom_sales_point_2")).toMatchObject({ flag: "empty_old" });
    expect(existsSync(`${out}.summary.json`)).toBe(true);
    const s = JSON.parse(readFileSync(`${out}.summary.json`, "utf8"));
    expect(s).toMatchObject({ model: "offline (no AI)", input_rows: 4, already_done: 2, processed: 2 });
  }, CLI_TIMEOUT_MS);

  it("refuses to run without the key unless --offline, and rejects bad input before any call", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-rw-"));
    const input = join(dir, "in.csv");
    writeFileSync(input, `product_id,key,vendor,title,old_text,allowed_caps\n1,k,V,T,"x",premium\n`);
    expect(() => run(input, join(dir, "o.csv"))).toThrow(/allowed_caps not a capitals word: premium/);
    writeFileSync(input, `product_id,key,text\n1,k,x\n`);
    expect(() => run(input, join(dir, "o.csv"))).toThrow(/Missing column/);
    const noKey = () => execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/rewrite-sales-points.ts"),
      join(dir, "in.csv"), join(dir, "o2.csv"), "--rpm", "10", "--max-calls", "10", "--rpd", "500", "--ledger", join(dir, "ledger.json")], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GEMINI_API_KEY: "" } });
    writeFileSync(input, `product_id,key,vendor,title,old_text\n1,k,V,T,"STACKED - x"\n`);
    expect(noKey).toThrow(/GEMINI_API_KEY is not set/);
  }, CLI_TIMEOUT_MS);
});
