/**
 * The rewrite batch must not use up the Gemini free-tier quota the app needs:
 * spacing (--rpm), a daily budget (--max-calls), a clean stop on a per-day
 * 429, wait-and-retry on a per-minute 429. Fake call / sleep / clock: no network.
 */
import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quotaGuard, quotaKind, retryDelayMs, pacificDay, StopRun } from "../../scripts/lib/quota-guard";
import { parseCsv } from "../../scripts/lib/sales-point-csv";

// the shape @google/generative-ai throws (GoogleGenerativeAIFetchError)
const err429 = (quotaId: string, retryDelay?: string) => Object.assign(new Error(`[429 Too Many Requests] You exceeded your current quota`), {
  status: 429,
  errorDetails: [
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId }] },
    ...(retryDelay ? [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] : []),
  ],
});
const DAY = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
const MINUTE = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";

const fakeTime = () => {
  let t = 0;
  const waits: number[] = [];
  return { waits, now: () => t, sleep: async (ms: number) => { waits.push(ms); t += ms; } };
};

describe("quota error reading", () => {
  it("tells a per-day 429 from a per-minute one, and reads Google's retry delay", () => {
    expect(quotaKind(err429(DAY))).toBe("daily");
    expect(quotaKind(err429(MINUTE))).toBe("minute");
    expect(quotaKind(Object.assign(new Error("429 Too Many Requests"), { status: 429 }))).toBe("minute"); // unnamed -> retry, never assumed daily-free
    expect(quotaKind(Object.assign(new Error("Internal"), { status: 500 }))).toBe("other");
    expect(retryDelayMs(err429(MINUTE, "41.2s"))).toBe(41200);
    expect(retryDelayMs(err429(MINUTE))).toBeUndefined();
  });

  it("Pacific day is the day Google resets requests-per-day", () => {
    expect(pacificDay(new Date("2026-12-07T07:59:00Z"))).toBe("2026-12-06"); // 23:59 Pacific
    expect(pacificDay(new Date("2026-12-07T08:00:00Z"))).toBe("2026-12-07");
  });
});

describe("quotaGuard", () => {
  it("--rpm spaces calls across parallel workers", async () => {
    // all three workers ask at t=0 (the clock stands still): they wait 0, 2 s and 4 s
    const waits: number[] = [];
    const g = quotaGuard(async () => "ok", { maxCalls: Infinity, rpm: 30, sleep: async (ms) => { waits.push(ms); }, now: () => 0 });
    await Promise.all([g.complete("a"), g.complete("b"), g.complete("c")]);
    expect(waits).toEqual([2000, 4000]);
    // a later call after the spacing has passed does not wait
    const g2 = quotaGuard(async () => "ok", { maxCalls: Infinity, rpm: 30, sleep: async (ms) => { waits.push(ms); }, now: (() => { let t = 0; return () => (t += 5000); })() });
    waits.length = 0;
    await g2.complete("a");
    await g2.complete("b");
    expect(waits).toEqual([]);
  });

  it("--max-calls: counts today's earlier requests and stops before sending one over budget", async () => {
    const call = vi.fn().mockResolvedValue("ok");
    const g = quotaGuard(call, { maxCalls: 5, usedBefore: 3 });
    await g.complete("a");
    await g.complete("b");
    await expect(g.complete("c")).rejects.toBeInstanceOf(StopRun);
    expect(call).toHaveBeenCalledTimes(2);
    expect(g.state).toMatchObject({ requests: 2, stopped: "max_calls" });
  });

  it("parallel workers cannot overshoot the budget", async () => {
    const call = vi.fn().mockResolvedValue("ok");
    const g = quotaGuard(call, { maxCalls: 3 });
    const r = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => g.complete(String(i))));
    expect(call).toHaveBeenCalledTimes(3);
    expect(r.filter((x) => x.status === "rejected").length).toBe(5);
  });

  it("a per-day 429 stops at once: no retry, and nothing more is sent", async () => {
    const ft = fakeTime();
    const call = vi.fn().mockRejectedValue(err429(DAY));
    const g = quotaGuard(call, { maxCalls: 100, sleep: ft.sleep, now: ft.now });
    await expect(g.complete("a")).rejects.toMatchObject({ reason: "daily_quota" });
    await expect(g.complete("b")).rejects.toMatchObject({ reason: "daily_quota" });
    expect(call).toHaveBeenCalledTimes(1);
    expect(ft.waits).toEqual([]);
  });

  it("a per-minute 429 waits (Google's delay, at least the backoff) and retries", async () => {
    const ft = fakeTime();
    const call = vi.fn().mockRejectedValueOnce(err429(MINUTE, "41s")).mockRejectedValueOnce(err429(MINUTE)).mockResolvedValue("ok");
    const g = quotaGuard(call, { maxCalls: 100, sleep: ft.sleep, now: ft.now });
    await expect(g.complete("a")).resolves.toBe("ok");
    expect(ft.waits).toEqual([41000, 4000]);
    expect(g.state).toMatchObject({ requests: 3, retries: 2, stopped: null }); // failed requests count toward the budget
  });

  it("a 429 that does not clear stops the run instead of failing row after row", async () => {
    const ft = fakeTime();
    const call = vi.fn().mockRejectedValue(err429(MINUTE));
    const g = quotaGuard(call, { maxCalls: 100, maxRetries: 2, sleep: ft.sleep, now: ft.now });
    await expect(g.complete("a")).rejects.toMatchObject({ reason: "quota_not_clearing" });
    expect(call).toHaveBeenCalledTimes(3);
    await expect(g.complete("b")).rejects.toBeInstanceOf(StopRun);
    expect(call).toHaveBeenCalledTimes(3);
  });

  it("other errors (400) are not retried and do not stop the run", async () => {
    const call = vi.fn().mockRejectedValueOnce(Object.assign(new Error("bad"), { status: 400 })).mockResolvedValue("ok");
    const g = quotaGuard(call, { maxCalls: 100 });
    await expect(g.complete("a")).rejects.toThrow("bad");
    await expect(g.complete("b")).resolves.toBe("ok");
    expect(g.state.stopped).toBeNull();
  });
});

// CLI tests spawn several node processes: slow on Windows (11.8 s seen), so not vitest's 10 s default
const CLI_TIMEOUT_MS = 60_000;

describe("rewrite-sales-points CLI: --max-calls stop and resume (offline, no network)", () => {
  const root = join(__dirname, "../..");
  const run = (args: string[]) => {
    try {
      execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/rewrite-sales-points.ts"), ...args],
        { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GEMINI_API_KEY: "" } });
      return { code: 0, err: "" };
    } catch (e: any) {
      return { code: e.status as number, err: String(e.stderr) };
    }
  };

  it("real runs need --rpm, --max-calls and --ledger; gemini also --rpd, with the app's 50 a day kept", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-q-"));
    writeFileSync(join(dir, "in.csv"), `product_id,key,vendor,title,old_text\n1,k,V,T,"STACKED - x"\n`);
    const io = [join(dir, "in.csv"), join(dir, "o.csv")];
    const L = ["--ledger", join(dir, "ledger.json")];
    const r = run([...io, "--max-calls", "10", "--rpm", "10"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/--rpm, --max-calls and --ledger are required/);
    expect(run([...io, "--rpm", "0", "--max-calls", "10", ...L]).err).toMatch(/--rpm must be a whole number/);
    expect(run([...io, "--rpm", "10", "--max-calls", "10", ...L]).err).toMatch(/--rpd is required for gemini/);
    expect(run([...io, "--rpm", "10", "--max-calls", "451", "--rpd", "500", ...L]).err).toMatch(/leaves the app fewer than 50 .* use at most 450/);
    // 450 of 500 is allowed: it gets past the checks to the missing key
    expect(run([...io, "--rpm", "10", "--max-calls", "450", "--rpd", "500", ...L]).err).toMatch(/GEMINI_API_KEY is not set/);
  }, CLI_TIMEOUT_MS);

  // offline, a row that fails the rules uses 3 calls
  const threeRows = (dir: string) => {
    const input = join(dir, "in.csv");
    writeFileSync(input, [
      "product_id,key,vendor,title,old_text",
      `1,k1,V,T,"STACKED FIT - one"`,
      `2,k1,V,T,"STACKED FIT - two"`,
      `3,k1,V,T,"Stacked Fit: Already fine"`,
    ].join("\n"));
    return input;
  };

  it("stops cleanly at the budget (exit 3, summary written, cut-off row left open); a same-day rerun sends nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-q-"));
    const input = threeRows(dir);
    const out = join(dir, "out.csv");
    const L = ["--ledger", join(dir, "ledger.json")];
    const first = run([input, out, "--offline", "--concurrency", "1", "--max-calls", "4", ...L]);
    expect(first.code).toBe(3);
    expect(first.err).toMatch(/STOPPED: max_calls/);
    const rows = parseCsv(readFileSync(out, "utf8")).slice(1);
    expect(rows.map((r) => r[0])).toEqual(["1"]); // row 2 was cut off after 1 call: not written
    const s = JSON.parse(readFileSync(`${out}.summary.json`, "utf8"));
    expect(s).toMatchObject({ stopped: "max_calls", api_requests_this_run: 4, calls_used_today: 4, rows_left_open: 2, max_calls_per_day: 4 });
    expect(s.calls_by_pacific_day[s.pacific_day]).toBe(4);
    const ledger = JSON.parse(readFileSync(join(dir, "ledger.json"), "utf8"));
    expect(ledger["offline/offline"][s.pacific_day]).toBe(4);
    expect(existsSync(join(dir, "ledger.json.lock"))).toBe(false); // lock released

    const again = run([input, out, "--offline", "--concurrency", "1", "--max-calls", "4", ...L]);
    expect(again.code).toBe(3);
    const s2 = JSON.parse(readFileSync(`${out}.summary.json`, "utf8"));
    expect(s2).toMatchObject({ api_requests_this_run: 0, calls_used_today: 4, rows_left_open: 2 });

    const more = run([input, out, "--offline", "--concurrency", "1", "--max-calls", "20", ...L]); // a bigger budget the same day
    expect(more.code).toBe(0);
    const s3 = JSON.parse(readFileSync(`${out}.summary.json`, "utf8"));
    expect(s3).toMatchObject({ stopped: null, api_requests_this_run: 3, calls_used_today: 7, rows_left_open: 0 });
    expect(parseCsv(readFileSync(out, "utf8")).slice(1).map((r) => r[0]).sort()).toEqual(["1", "2", "3"]);
  }, CLI_TIMEOUT_MS);

  it("a DIFFERENT out file the same day shares the ledger budget (the hole Speedy found)", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-q-"));
    const input = threeRows(dir);
    const L = ["--ledger", join(dir, "ledger.json")];
    expect(run([input, join(dir, "a.csv"), "--offline", "--concurrency", "1", "--max-calls", "4", ...L]).code).toBe(3);
    const b = run([input, join(dir, "b.csv"), "--offline", "--concurrency", "1", "--max-calls", "4", ...L]);
    expect(b.code).toBe(3);
    const sb = JSON.parse(readFileSync(join(dir, "b.csv.summary.json"), "utf8"));
    expect(sb).toMatchObject({ api_requests_this_run: 0, calls_used_today: 4, stopped: "max_calls" });
  }, CLI_TIMEOUT_MS);

  it("a second run while the ledger is locked refuses, and sends nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-q-"));
    const input = threeRows(dir);
    writeFileSync(join(dir, "ledger.json.lock"), "pid 999, since 2026-12-06T00:00:00Z\n");
    const r = run([input, join(dir, "o.csv"), "--offline", "--max-calls", "20", "--ledger", join(dir, "ledger.json")]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Another run holds the ledger lock .*pid 999/);
    expect(existsSync(join(dir, "o.csv"))).toBe(false);
    expect(existsSync(join(dir, "ledger.json.lock"))).toBe(true); // not ours: left alone
  }, CLI_TIMEOUT_MS);

  it("prints calls used today next to --rpd and the margin left", () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-q-"));
    const input = threeRows(dir);
    const out = join(dir, "o.csv");
    const r = run([input, out, "--offline", "--concurrency", "1", "--max-calls", "100", "--rpd", "500", "--ledger", join(dir, "ledger.json")]);
    expect(r.code).toBe(0);
    const s = JSON.parse(readFileSync(`${out}.summary.json`, "utf8"));
    expect(s).toMatchObject({ rpd: 500, calls_used_today: 6, rpd_margin_left: 494 });
  }, CLI_TIMEOUT_MS);
});
