/**
 * READ-ONLY batch: rewrite existing sales points to the #22 rules.
 *
 * Usage:
 *   npx tsx scripts/rewrite-sales-points.ts input.csv output.csv [options]
 *
 * Options:
 *   --provider <name>    gemini (default) or openai
 *   --model <name>       gemini: default gemini-3.5-flash-lite (Google shut
 *                        gemini-2.5-flash down on 2026-12-01 and routes it there)
 *                        openai: default gpt-6-luna; always sent with
 *                        reasoning_effort "none" (scripts/lib/openai-call.ts)
 *   --concurrency <n>    rows in flight at once (default 4)
 *   --rpm <n>            REQUIRED (unless --offline): requests per minute; calls
 *                        are spaced 60/n seconds apart. Set it below the model's
 *                        free-tier RPM in AI Studio.
 *   --max-calls <n>      REQUIRED (unless --offline): daily budget of API requests
 *                        (failed ones count too) per provider + model, per Pacific
 *                        day (Google resets requests-per-day at midnight Pacific),
 *                        counted in the --ledger file across ALL runs.
 *   --ledger <path>      REQUIRED (unless --offline): one fixed JSON file that
 *                        counts requests per provider/model/day for every run,
 *                        whatever the output file (scripts/lib/call-ledger.ts).
 *                        Locked while a run is active: a second run refuses.
 *                        In a throwaway container: a mounted host path.
 *   --rpd <n>            REQUIRED for gemini (unless --offline): the model's
 *                        requests-per-day limit as read in AI Studio. A
 *                        --max-calls that leaves the app fewer than 50 is refused.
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
 * Quota (scripts/lib/quota-guard.ts): the run STOPS cleanly - summary written,
 * remaining rows left open for the next run, exit code 3 - when
 *   - the --max-calls budget for today is used up (requests sent by earlier
 *     runs today, any output file, are read from the --ledger file), or
 *   - Gemini answers 429 for a per-day quota, or
 *   - OpenAI answers 429 insufficient_quota (the key's spend cap is reached), or
 *   - the key is refused (401 / 403), or
 *   - a 429 does not clear after 5 retries.
 * A per-minute 429 (or 5xx / network error) waits (Google's retry delay, at
 * least 2, 4, 8, 16, 32 s) and retries. A row cut off by a stop is not written,
 * so the next run does it again from the start.
 *
 * What it touches: reads input.csv, writes output.csv and the summary file,
 * calls the Gemini API (env GEMINI_API_KEY) or the OpenAI API (env
 * OPENAI_API_KEY). Keys are read from the environment only - never from
 * argv or a file - and never printed. It has no Shopify client and no
 * database connection. With openai the summary has an estimated USD cost
 * (prices in scripts/lib/openai-call.ts); the bill is on the key's usage page.
 */
import * as fs from "fs";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { rewriteSalesPoint, salesPointLength, factCode, type CompleteFn, type RewriteInput } from "../shared/sales-point-rewrite.ts";
import { parseCsv, csvCell, columns, parseAllowedCaps } from "./lib/sales-point-csv.ts";
import { quotaGuard, StopRun, pacificDay } from "./lib/quota-guard.ts";
import { openLedger, LedgerLocked, APP_RESERVE_PER_DAY } from "./lib/call-ledger.ts";
import { openaiCall, emptyUsage, estimateUsd, hideKeys, OPENAI_DEFAULT_MODEL, OPENAI_PRICES } from "./lib/openai-call.ts";

const OUT_COLUMNS = [
  "product_id", "key", "vendor", "title", "old_text", "new_text", "old_length", "new_length", "pass",
  "failed_rules", "warnings", "new_facts", "attempts", "flag", "last_candidate", "allowed_caps",
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !(i > 0 && /^--(provider|model|concurrency|limit|rpm|max-calls|ledger|rpd)$/.test(all[i - 1])));
const [inputFile, outputFile] = positional;
if (!inputFile || !outputFile) {
  console.error("Usage: npx tsx scripts/rewrite-sales-points.ts input.csv output.csv --rpm n --max-calls n --ledger path [--rpd n] [--provider gemini|openai] [--model m] [--concurrency n] [--limit n] [--offline]");
  process.exit(2);
}
const offline = process.argv.includes("--offline");
const provider = arg("provider") ?? "gemini";
if (provider !== "gemini" && provider !== "openai") {
  console.error(`--provider must be gemini or openai (got "${provider}")`);
  process.exit(2);
}
const model = arg("model") ?? (provider === "openai" ? OPENAI_DEFAULT_MODEL : "gemini-3.5-flash-lite");
// catch a model given to the wrong provider before any call
if ((provider === "openai") === /^gemini/i.test(model)) {
  console.error(`--model ${model} does not belong to --provider ${provider}`);
  process.exit(2);
}
const concurrency = Math.max(1, Number(arg("concurrency") ?? 4));
const limit = arg("limit") !== undefined ? Number(arg("limit")) : Infinity;
const positiveInt = (name: string): number | undefined => {
  const v = arg(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) {
    console.error(`--${name} must be a whole number of 1 or more (got "${v}")`);
    process.exit(2);
  }
  return n;
};
const rpm = positiveInt("rpm");
const maxCalls = positiveInt("max-calls");
const rpd = positiveInt("rpd");
const ledgerPath = arg("ledger");
if (!offline && (rpm === undefined || maxCalls === undefined || !ledgerPath)) {
  console.error("--rpm, --max-calls and --ledger are required: read the model's RPM and daily limit (AI Studio for Gemini, the limits page for OpenAI), set --rpm and --max-calls well under them, and point --ledger at one fixed file that every run shares.");
  process.exit(2);
}
if (!offline && provider === "gemini" && rpd === undefined) {
  console.error("--rpd is required for gemini: the model's requests-per-day limit as read in AI Studio (the app shares it).");
  process.exit(2);
}
if (rpd !== undefined && maxCalls !== undefined && maxCalls > rpd - APP_RESERVE_PER_DAY) {
  console.error(`--max-calls ${maxCalls} leaves the app fewer than ${APP_RESERVE_PER_DAY} of --rpd ${rpd} a day; use at most ${rpd - APP_RESERVE_PER_DAY}.`);
  process.exit(2);
}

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

// ---- ledger: taken BEFORE the output file is touched, so a refused run changes nothing ----
const today = pacificDay();
const scope = `${offline ? "offline" : provider}/${offline ? "offline" : model}`;
// requests already sent today by ANY run for this provider/model, so --max-calls is a DAILY budget
let ledger: ReturnType<typeof openLedger> | null = null;
if (ledgerPath) {
  try {
    ledger = openLedger(ledgerPath, scope, today);
  } catch (e: any) {
    console.error(e instanceof LedgerLocked ? e.message : `Cannot open the ledger: ${e?.message ?? e}`);
    process.exit(2);
  }
  // release the lock however the process ends
  process.on("exit", () => ledger?.release());
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { ledger?.release(); process.exit(130); });
}
const usedBefore = ledger?.usedBefore ?? 0;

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
const summaryFile = `${outputFile}.summary.json`;

const usage = emptyUsage();
function geminiCall(): (prompt: string) => Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    console.error("GEMINI_API_KEY is not set (use --offline to check the pipeline without AI).");
    process.exit(2);
  }
  const m = new GoogleGenerativeAI(key).getGenerativeModel({ model });
  return async (prompt) => {
    const res = await m.generateContent(prompt);
    usage.calls++;
    const u: any = res.response.usageMetadata ?? {};
    usage.promptTokens += u.promptTokenCount ?? 0;
    usage.cachedTokens += u.cachedContentTokenCount ?? 0;
    usage.outputTokens += (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0); // Gemini bills thinking as output
    usage.thoughtTokens += u.thoughtsTokenCount ?? 0;
    usage.totalTokens += u.totalTokenCount ?? 0;
    return res.response.text();
  };
}
function openaiFromEnv(): (prompt: string) => Promise<string> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    console.error("OPENAI_API_KEY is not set (use --offline to check the pipeline without AI).");
    process.exit(2);
  }
  if (!OPENAI_PRICES[model]) console.error(`note: no price for ${model} in scripts/lib/openai-call.ts; the summary will have no cost estimate`);
  return openaiCall({ key, model, usage });
}
const send = offline
  ? async (p: string) => { usage.calls++; return /Old sales point: (.*)/.exec(p)?.[1] ?? ""; }
  : provider === "openai" ? openaiFromEnv() : geminiCall();
// counted in the ledger BEFORE it is sent, so a killed run has still counted it
const call = (p: string) => { ledger?.add(); return send(p); };
const guard = quotaGuard(call, { maxCalls: maxCalls ?? Infinity, usedBefore, rpm });
const complete: CompleteFn = guard.complete;

// ---- run ----
const summary = {
  provider: offline ? "offline" : provider,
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
  estimated_usd: null as number | null,
  rpm: rpm ?? null,
  rpd: rpd ?? null,
  ledger: ledgerPath ?? null,
  ledger_scope: scope,
  rpd_margin_left: null as number | null,
  max_calls_per_day: maxCalls ?? null,
  stopped: null as string | null,
  stop_detail: "",
  rows_left_open: 0,
  api_requests_this_run: 0,
  api_retries_this_run: 0,
  pacific_day: today,
  calls_used_today: 0,
  calls_by_pacific_day: {} as Record<string, number>,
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
    if (e instanceof StopRun) return; // quota stop: row not written, the next run does it again
    bump(summary.flags, "error");
    line = [row.productId, row.key, row.vendor, row.title, row.oldText, "", salesPointLength(row.oldText.trim()), "",
      "no", `error: ${hideKeys(String(e?.message ?? e)).slice(0, 200)}`, "", "", "", "error", "", row.allowedCaps.join(" ")];
  }
  fs.appendFileSync(outputFile, line.map(csvCell).join(",") + "\n");
  summary.processed++;
  if (summary.processed % 100 === 0) console.error(`... ${summary.processed}/${todo.length}`);
}

(async () => {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (next < todo.length && !guard.state.stopped) await one(todo[next++]);
  }));
  summary.api_requests_this_run = guard.state.requests;
  summary.api_retries_this_run = guard.state.retries;
  summary.calls_used_today = ledger ? ledger.usedToday() : guard.state.requests;
  summary.calls_by_pacific_day = ledger ? ledger.byDay() : { [today]: guard.state.requests };
  summary.rpd_margin_left = rpd !== undefined ? rpd - summary.calls_used_today : null;
  summary.stopped = guard.state.stopped;
  summary.stop_detail = guard.state.stopDetail;
  summary.rows_left_open = rows.length - done.size - summary.processed;
  if (!offline && provider === "openai") summary.estimated_usd = estimateUsd(model, usage);
  fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2) + "\n");
  console.error(`rows ${rows.length}: ${done.size} already done, ${summary.processed} processed now`);
  console.error("flags:", JSON.stringify(summary.flags));
  console.error("failed rules (final):", JSON.stringify(summary.failed_rules));
  console.error("new_fact (final rows):", JSON.stringify(summary.new_fact_final), "| in rejected candidates:", JSON.stringify(summary.new_fact_in_rejected_candidates));
  console.error(`model ${summary.model}: ${usage.calls} calls, tokens prompt ${usage.promptTokens} / output ${usage.outputTokens} / thinking ${usage.thoughtTokens}, cached ${usage.cachedTokens}, ${guard.state.retries} API retries`);
  if (summary.estimated_usd !== null) console.error(`estimated cost: $${summary.estimated_usd.toFixed(4)} (estimate from list prices; the bill is on the key's usage page)`);
  if (!offline && provider === "openai" && usage.thoughtTokens > 0) console.error(`WARNING: ${usage.thoughtTokens} reasoning tokens despite reasoning_effort "none" - check before a bigger run`);
  console.error(`requests: ${guard.state.requests} this run, ${summary.calls_used_today} today (${today} Pacific)${maxCalls ? ` of --max-calls ${maxCalls}` : ""}; rows left open: ${summary.rows_left_open}`);
  if (rpd !== undefined) console.error(`calls used today ${summary.calls_used_today} of --rpd ${rpd}, margin left ${rpd - summary.calls_used_today} (the app's own Gemini calls are NOT in the ledger; this margin is what it has)`);
  if (guard.state.stopped) {
    console.error(`STOPPED: ${guard.state.stopped}${guard.state.stopDetail ? ` - ${guard.state.stopDetail}` : ""}. ${({
      quota_not_clearing: "Run the same command again later",
      spend_cap: "The key's spend cap is reached: nothing more can be sent until the cap is raised (Willabor's decision)",
      auth: "The key was refused: check that the right key is in the environment",
    } as Record<string, string>)[guard.state.stopped] ?? "Run the same command again after midnight Pacific"}; the next run resumes with the open rows.`);
    process.exitCode = 3;
  }
})();
