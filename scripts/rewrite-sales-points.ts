/**
 * READ-ONLY batch: rewrite existing sales points to the #22 rules.
 *
 * Usage:
 *   npx tsx scripts/rewrite-sales-points.ts input.csv output.csv [options]
 *
 * Options:
 *   --model <name>       Gemini model (default gemini-3.5-flash-lite: Google shut
 *                        gemini-2.5-flash down on 2026-12-01 and routes it there)
 *   --concurrency <n>    rows in flight at once (default 4)
 *   --limit <n>          only the first n rows not yet done (for a trial)
 *   --offline            no AI: the "model" returns the old text unchanged.
 *                        Only for checking the pipeline and the file format.
 *
 * Input columns (header row, any order): product_id, key, vendor, title,
 *   old_text; optional allowed_caps (as in the checker).
 * Output columns: product_id, key, vendor, title, old_text, new_text,
 *   old_length, new_length, pass, failed_rules, warnings, new_facts, attempts,
 *   flag, last_candidate, allowed_caps.
 *   new_text is filled ONLY when the row passes the checker and the fact guard.
 *   flag: "" rewritten | kept (old text already passed) | empty_old |
 *   nothing_left (only fabric %/care) | failed_rules | new_fact | error.
 *
 * Resumable: if output.csv exists, rows already in it (except flag "error")
 * are not sent again. A summary goes to stderr and to <output>.summary.json.
 *
 * What it touches: reads input.csv, writes output.csv and the summary file,
 * calls the Gemini API (GEMINI_API_KEY). It has no Shopify client and no
 * database connection.
 */
import * as fs from "fs";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { rewriteSalesPoint, salesPointLength, factCode, type CompleteFn, type RewriteInput } from "../shared/sales-point-rewrite.ts";
import { parseCsv, csvCell, columns, parseAllowedCaps } from "./lib/sales-point-csv.ts";

const OUT_COLUMNS = [
  "product_id", "key", "vendor", "title", "old_text", "new_text", "old_length", "new_length", "pass",
  "failed_rules", "warnings", "new_facts", "attempts", "flag", "last_candidate", "allowed_caps",
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !(i > 0 && /^--(model|concurrency|limit)$/.test(all[i - 1])));
const [inputFile, outputFile] = positional;
if (!inputFile || !outputFile) {
  console.error("Usage: npx tsx scripts/rewrite-sales-points.ts input.csv output.csv [--model m] [--concurrency n] [--limit n] [--offline]");
  process.exit(2);
}
const offline = process.argv.includes("--offline");
const model = arg("model") ?? "gemini-3.5-flash-lite";
const concurrency = Math.max(1, Number(arg("concurrency") ?? 4));
const limit = arg("limit") !== undefined ? Number(arg("limit")) : Infinity;

// ---- input ----
const [header, ...data] = parseCsv(fs.readFileSync(inputFile, "utf8").replace(/^﻿/, ""));
const col = columns(header);
const idx = { id: col("product_id"), key: col("key"), vendor: col("vendor"), title: col("title"), old: col("old_text"), caps: col("allowed_caps") };
const missing = ["product_id", "key", "vendor", "title", "old_text"].filter((c) => col(c) < 0);
if (missing.length) {
  console.error(`Missing column(s): ${missing.join(", ")}. Found: ${header.join(", ")}`);
  process.exit(2);
}
const inputErrors: string[] = [];
const rows: RewriteInput[] = data.map((r, n) => {
  const caps = parseAllowedCaps(idx.caps >= 0 ? r[idx.caps] : undefined);
  if (caps.invalid.length) inputErrors.push(`row ${n + 2}: allowed_caps not a capitals word: ${caps.invalid.join(", ")}`);
  return { productId: r[idx.id] ?? "", key: r[idx.key] ?? "", vendor: r[idx.vendor] ?? "", title: r[idx.title] ?? "", oldText: r[idx.old] ?? "", allowedCaps: caps.words };
});
if (inputErrors.length) {
  console.error(`Input errors (nothing was sent):\n${inputErrors.slice(0, 20).join("\n")}`);
  process.exit(2);
}
const rowKey = (id: string, key: string) => `${id}\u0000${key}`;
const dup = rows.map((r) => rowKey(r.productId, r.key)).filter((k, i, a) => a.indexOf(k) !== i);
if (dup.length) {
  console.error(`Duplicate product_id + key rows: ${dup.slice(0, 5).map((k) => k.replace("\u0000", " ")).join("; ")}`);
  process.exit(2);
}

// ---- resume ----
const done = new Map<string, string[]>();
if (fs.existsSync(outputFile)) {
  const [oh, ...od] = parseCsv(fs.readFileSync(outputFile, "utf8"));
  if (oh.join(",") !== OUT_COLUMNS.join(",")) {
    console.error(`${outputFile} exists but is not a rewrite output file; not touching it.`);
    process.exit(2);
  }
  const flagAt = OUT_COLUMNS.indexOf("flag");
  for (const r of od) if (r[flagAt] !== "error") done.set(rowKey(r[0], r[1]), r);
}
fs.writeFileSync(outputFile, [OUT_COLUMNS.join(","), ...[...done.values()].map((r) => r.map(csvCell).join(","))].join("\n") + "\n");
const todo = rows.filter((r) => !done.has(rowKey(r.productId, r.key))).slice(0, limit);

// ---- model ----
const usage = { calls: 0, promptTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0, retries: 0 };
function geminiComplete(): CompleteFn {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    console.error("GEMINI_API_KEY is not set (use --offline to check the pipeline without AI).");
    process.exit(2);
  }
  const m = new GoogleGenerativeAI(key).getGenerativeModel({ model });
  return async (prompt) => {
    for (let wait = 2000; ; wait *= 2) {
      try {
        const res = await m.generateContent(prompt);
        usage.calls++;
        const u: any = res.response.usageMetadata ?? {};
        usage.promptTokens += u.promptTokenCount ?? 0;
        usage.outputTokens += u.candidatesTokenCount ?? 0;
        usage.thoughtTokens += u.thoughtsTokenCount ?? 0;
        usage.totalTokens += u.totalTokenCount ?? 0;
        return res.response.text();
      } catch (e: any) {
        const status = e?.status ?? 0;
        if (wait > 32000 || !(status === 429 || status >= 500 || status === 0)) throw e;
        usage.retries++;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  };
}
const complete: CompleteFn = offline
  ? (() => { const fake: CompleteFn = async (p) => { usage.calls++; return /Old sales point: (.*)/.exec(p)?.[1] ?? ""; }; return fake; })()
  : geminiComplete();

// ---- run ----
const summary = {
  model: offline ? "offline (no AI)" : model,
  input_rows: rows.length,
  already_done: done.size,
  processed: 0,
  flags: {} as Record<string, number>,
  failed_rules: {} as Record<string, number>,
  new_fact_final: {} as Record<string, number>,
  new_fact_in_rejected_candidates: {} as Record<string, number>,
  attempts_total: 0,
  usage,
};
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };

async function one(row: RewriteInput): Promise<void> {
  let line: unknown[];
  try {
    const r = await rewriteSalesPoint(row, complete);
    summary.attempts_total += r.attempts;
    bump(summary.flags, r.flag || "rewritten");
    for (const p of r.failedRules) bump(summary.failed_rules, p.replace(/[:(].*$/, "").trim());
    for (const f of r.newFacts) bump(summary.new_fact_final, f.rule);
    for (const f of r.rejectedFacts) bump(summary.new_fact_in_rejected_candidates, f.rule);
    line = [row.productId, row.key, row.vendor, row.title, row.oldText, r.newText,
      salesPointLength(row.oldText.trim()), r.newText ? salesPointLength(r.newText) : "",
      r.pass ? "yes" : "no", r.failedRules.join("; "), r.warnings.join("; "), r.newFacts.map(factCode).join("; "),
      r.attempts, r.flag, r.lastCandidate, row.allowedCaps.join(" ")];
  } catch (e: any) {
    bump(summary.flags, "error");
    line = [row.productId, row.key, row.vendor, row.title, row.oldText, "", salesPointLength(row.oldText.trim()), "",
      "no", `error: ${String(e?.message ?? e).slice(0, 200)}`, "", "", "", "error", "", row.allowedCaps.join(" ")];
  }
  fs.appendFileSync(outputFile, line.map(csvCell).join(",") + "\n");
  summary.processed++;
  if (summary.processed % 100 === 0) console.error(`... ${summary.processed}/${todo.length}`);
}

(async () => {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (next < todo.length) await one(todo[next++]);
  }));
  fs.writeFileSync(`${outputFile}.summary.json`, JSON.stringify(summary, null, 2) + "\n");
  console.error(`rows ${rows.length}: ${done.size} already done, ${summary.processed} processed now`);
  console.error("flags:", JSON.stringify(summary.flags));
  console.error("failed rules (final):", JSON.stringify(summary.failed_rules));
  console.error("new_fact (final rows):", JSON.stringify(summary.new_fact_final), "| in rejected candidates:", JSON.stringify(summary.new_fact_in_rejected_candidates));
  console.error(`model ${summary.model}: ${usage.calls} calls, tokens prompt ${usage.promptTokens} / output ${usage.outputTokens} / thinking ${usage.thoughtTokens}, ${usage.retries} API retries`);
})();
