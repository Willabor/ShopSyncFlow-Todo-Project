/**
 * OpenAI provider for the rewrite batch. Fake fetch: no network, no key.
 * reasoning_effort "none" is mandatory (Speedy): the luna/terra default is
 * "medium" and reasoning tokens are billed as output.
 */
import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openaiCall, emptyUsage, estimateUsd, hideKeys, OPENAI_URL } from "../../scripts/lib/openai-call";
import { quotaGuard, StopRun } from "../../scripts/lib/quota-guard";

const FAKE_KEY = "sk-test-NOT-A-REAL-KEY-0000";
const ok = (content: string, usage: object = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage }), { status: 200 });
const fail = (status: number, code: string, message = "x") =>
  new Response(JSON.stringify({ error: { code, message, type: code } }), { status });

describe("openaiCall", () => {
  it("sends reasoning_effort none, the model and the prompt; the key only in the Authorization header", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => ok("Stacked Fit: Jeans"));
    const out = await openaiCall({ key: FAKE_KEY, model: "gpt-6-luna", usage: emptyUsage(), fetchFn })("PROMPT");
    expect(out).toBe("Stacked Fit: Jeans");
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(OPENAI_URL);
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body);
    expect(body.reasoning_effort).toBe("none");
    expect(body).toMatchObject({ model: "gpt-6-luna", messages: [{ role: "user", content: "PROMPT" }], max_completion_tokens: 200 });
    expect(init.headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(init.body).not.toContain(FAKE_KEY);
    expect(url).not.toContain(FAKE_KEY);
  });

  it("every request has reasoning_effort none, also the retries", async () => {
    const fetchFn = vi.fn().mockImplementationOnce(async () => fail(429, "rate_limit_exceeded")).mockImplementation(async () => ok("A: b"));
    const g = quotaGuard(openaiCall({ key: FAKE_KEY, model: "gpt-6.1-terra", usage: emptyUsage(), fetchFn }), { maxCalls: 10, sleep: async () => {} });
    await g.complete("p1");
    await g.complete("p2");
    expect(fetchFn).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchFn.mock.calls) expect(JSON.parse(init.body).reasoning_effort).toBe("none");
  });

  it("adds up usage, cached and reasoning tokens; estimates USD from the price table", async () => {
    const usage = emptyUsage();
    const fetchFn = vi.fn().mockImplementation(async () => ok("A: b", {
      prompt_tokens: 500, completion_tokens: 50, total_tokens: 550,
      prompt_tokens_details: { cached_tokens: 100 }, completion_tokens_details: { reasoning_tokens: 0 },
    }));
    const c = openaiCall({ key: FAKE_KEY, model: "gpt-6-luna", usage, fetchFn });
    await c("a");
    await c("b");
    expect(usage).toMatchObject({ calls: 2, promptTokens: 1000, cachedTokens: 200, outputTokens: 100, thoughtTokens: 0, totalTokens: 1100 });
    // luna: 800 uncached x $0.10 + 200 cached x $0.01 + 100 out x $0.50, per 1M
    expect(estimateUsd("gpt-6-luna", usage)).toBeCloseTo((800 * 0.10 + 200 * 0.01 + 100 * 0.50) / 1e6, 12);
    expect(estimateUsd("gpt-6.1-terra", usage)).toBeCloseTo((800 * 1 + 200 * 0.05 + 100 * 5) / 1e6, 12);
    expect(estimateUsd("some-other-model", usage)).toBeNull();
  });

  it("errors carry status and code; nothing key-like survives in the message", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => fail(401, "invalid_api_key", "Incorrect API key provided: sk-proj-ab***********YrUA."));
    const e: any = await openaiCall({ key: FAKE_KEY, model: "gpt-6-luna", usage: emptyUsage(), fetchFn })("p").catch((x) => x);
    expect(e).toMatchObject({ status: 401, code: "invalid_api_key" });
    expect(e.message).not.toMatch(/sk-proj|YrUA/);
    expect(hideKeys(`key ${FAKE_KEY} and sk-proj-ab**YrUA`)).toBe("key sk-(hidden) and sk-(hidden)");
  });

  it("a network error is status 0 (retried by the guard)", async () => {
    const fetchFn = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockImplementation(async () => ok("A: b"));
    const g = quotaGuard(openaiCall({ key: FAKE_KEY, model: "gpt-6-luna", usage: emptyUsage(), fetchFn }), { maxCalls: 10, sleep: async () => {} });
    await expect(g.complete("p")).resolves.toBe("A: b");
    expect(g.state.retries).toBe(1);
  });
});

describe("quota guard with OpenAI errors", () => {
  const guarded = (fetchFn: any) => {
    const sleep = vi.fn(async () => {});
    return { sleep, g: quotaGuard(openaiCall({ key: FAKE_KEY, model: "gpt-6-luna", usage: emptyUsage(), fetchFn }), { maxCalls: 100, sleep }) };
  };

  it("429 insufficient_quota (spend cap reached) stops the run at once, no retry, nothing more sent", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => fail(429, "insufficient_quota", "You exceeded your current quota"));
    const { g, sleep } = guarded(fetchFn);
    await expect(g.complete("a")).rejects.toMatchObject({ reason: "spend_cap" });
    await expect(g.complete("b")).rejects.toBeInstanceOf(StopRun);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("429 rate_limit_exceeded waits and retries", async () => {
    const fetchFn = vi.fn().mockImplementationOnce(async () => fail(429, "rate_limit_exceeded")).mockImplementation(async () => ok("A: b"));
    const { g, sleep } = guarded(fetchFn);
    await expect(g.complete("a")).resolves.toBe("A: b");
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(g.state.stopped).toBeNull();
  });

  it("401 (key refused) stops the run instead of failing every row", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => fail(401, "invalid_api_key"));
    const { g } = guarded(fetchFn);
    await expect(g.complete("a")).rejects.toMatchObject({ reason: "auth" });
    await expect(g.complete("b")).rejects.toBeInstanceOf(StopRun);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

// CLI tests spawn several node processes: slow on Windows (11.8 s seen), so not vitest's 10 s default
const CLI_TIMEOUT_MS = 60_000;

describe("rewrite-sales-points CLI --provider (no network)", () => {
  const root = join(__dirname, "../..");
  const run = (args: string[], env: Record<string, string> = {}) => {
    try {
      execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/rewrite-sales-points.ts"), ...args],
        { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GEMINI_API_KEY: "", OPENAI_API_KEY: "", ...env } });
      return { code: 0, err: "" };
    } catch (e: any) {
      return { code: e.status as number, err: String(e.stderr) };
    }
  };
  const input = () => {
    const dir = mkdtempSync(join(tmpdir(), "sp-oa-"));
    writeFileSync(join(dir, "in.csv"), `product_id,key,vendor,title,old_text\n1,k,V,T,"STACKED - x"\n`);
    return { dir, in: join(dir, "in.csv"), out: join(dir, "o.csv") };
  };
  const flags = ["--rpm", "10", "--max-calls", "10", "--rpd", "500", "--ledger", join(mkdtempSync(join(tmpdir(), "sp-oa-l-")), "ledger.json")];

  it("openai without OPENAI_API_KEY refuses before any call", () => {
    const f = input();
    const r = run([f.in, f.out, "--provider", "openai", ...flags]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/OPENAI_API_KEY is not set/);
  }, CLI_TIMEOUT_MS);

  it("refuses an unknown provider and a model of the other provider", () => {
    const f = input();
    expect(run([f.in, f.out, "--provider", "claude", ...flags]).err).toMatch(/--provider must be gemini or openai/);
    expect(run([f.in, f.out, "--provider", "openai", "--model", "gemini-3.5-flash-lite", ...flags], { OPENAI_API_KEY: "sk-fake" }).err)
      .toMatch(/does not belong to --provider openai/);
    expect(run([f.in, f.out, "--model", "gpt-6-luna", ...flags], { GEMINI_API_KEY: "fake" }).err)
      .toMatch(/does not belong to --provider gemini/);
  }, CLI_TIMEOUT_MS);
});
