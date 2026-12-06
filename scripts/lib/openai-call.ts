/**
 * OpenAI Chat Completions call for the rewrite batch: one user prompt in,
 * one line of text out. Plain fetch, no npm package.
 *
 *   - reasoning_effort "none" on EVERY request. gpt-6-luna and gpt-6.1-terra
 *     default to "medium", and reasoning tokens are billed as output.
 *   - The key is passed in by the caller (read from env OPENAI_API_KEY at run
 *     time). It goes only into the Authorization header. Error messages are
 *     cleaned of anything that looks like a key before they are thrown, so
 *     they cannot end up in the output CSV or the log.
 *   - Errors carry `status` and `code` for scripts/lib/quota-guard.ts:
 *     429 insufficient_quota (spend cap reached) stops the run; 429
 *     rate_limit_exceeded / 5xx / network errors are retried; 401/403 stop.
 */

export const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
export const OPENAI_DEFAULT_MODEL = "gpt-6-luna";

/** USD per 1M tokens, Standard tier, read on developers.openai.com/api/docs/pricing and the model pages on 2026-12-06. */
export const OPENAI_PRICES: Record<string, { input: number; cachedInput: number; output: number }> = {
  "gpt-6-luna": { input: 0.10, cachedInput: 0.01, output: 0.50 },
  "gpt-6.1-terra": { input: 1.00, cachedInput: 0.05, output: 5.00 },
};

export interface TokenUsage {
  calls: number;
  promptTokens: number;
  /** part of promptTokens served from cache (cheaper) */
  cachedTokens: number;
  /** all output tokens, reasoning included (that is how both providers bill) */
  outputTokens: number;
  /** part of outputTokens spent on reasoning; must stay 0 with effort "none" */
  thoughtTokens: number;
  totalTokens: number;
}

export const emptyUsage = (): TokenUsage => ({ calls: 0, promptTokens: 0, cachedTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 });

/** Estimated USD for the tokens used; null when the model has no price in the table. */
export function estimateUsd(model: string, u: TokenUsage): number | null {
  const p = OPENAI_PRICES[model];
  if (!p) return null;
  const uncached = Math.max(0, u.promptTokens - u.cachedTokens);
  return (uncached * p.input + u.cachedTokens * p.cachedInput + u.outputTokens * p.output) / 1_000_000;
}

/** Anything that looks like an API key ("sk-...", including masked forms) is replaced. */
export const hideKeys = (s: string) => s.replace(/\bsk-[\w*.\-]+/g, "sk-(hidden)");

export interface OpenAiError extends Error {
  status: number;
  code: string;
}

export function openaiCall(opts: {
  key: string;
  model: string;
  usage: TokenUsage;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): (prompt: string) => Promise<string> {
  const fetchFn = opts.fetchFn ?? fetch;
  return async (prompt) => {
    let res: Response;
    try {
      res = await fetchFn(OPENAI_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          messages: [{ role: "user", content: prompt }],
          reasoning_effort: "none",
          max_completion_tokens: 200,
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      });
    } catch (e: any) {
      // network error / timeout: status 0, retried by the guard
      throw Object.assign(new Error(hideKeys(`OpenAI request failed: ${e?.message ?? e}`)), { status: 0, code: "network" });
    }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = String(json?.error?.code ?? json?.error?.type ?? "");
      const msg = hideKeys(String(json?.error?.message ?? res.statusText ?? ""));
      throw Object.assign(new Error(`OpenAI ${res.status}${code ? ` ${code}` : ""}: ${msg}`.slice(0, 300)), { status: res.status, code }) as OpenAiError;
    }
    const u = json?.usage ?? {};
    opts.usage.calls++;
    opts.usage.promptTokens += u.prompt_tokens ?? 0;
    opts.usage.cachedTokens += u.prompt_tokens_details?.cached_tokens ?? 0;
    opts.usage.outputTokens += u.completion_tokens ?? 0;
    opts.usage.thoughtTokens += u.completion_tokens_details?.reasoning_tokens ?? 0;
    opts.usage.totalTokens += u.total_tokens ?? 0;
    return String(json?.choices?.[0]?.message?.content ?? "");
  };
}
