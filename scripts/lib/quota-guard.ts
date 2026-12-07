/**
 * Keeps the rewrite batch inside the Gemini free-tier quota, so the batch
 * cannot use up the quota that the app needs for new listings.
 *
 *   - rpm:      calls are spaced at least 60000/rpm ms apart, across all workers
 *   - maxCalls: daily budget of API requests (every request sent counts,
 *               failed ones too). usedBefore = requests already sent today
 *               (Pacific day, when Google resets requests-per-day).
 *   - a 429 for a PER-DAY quota stops the run at once (StopRun "daily_quota")
 *   - a 429 for a per-minute quota (or an unnamed 429) and 5xx / network
 *     errors wait and retry; a 429 that has not cleared after maxRetries
 *     retries also stops the run ("quota_not_clearing") instead of
 *     failing row after row.
 *
 * OpenAI (scripts/lib/openai-call.ts errors carry status + code):
 *   - 429 insufficient_quota = the key's spend cap is reached -> stop ("spend_cap")
 *   - 401 / 403 = key missing, wrong or not allowed -> stop ("auth"), instead
 *     of failing every row with the same error
 *   - 429 rate_limit_exceeded -> per-minute: wait and retry
 *
 * After a stop, every later call throws StopRun at once and sends nothing.
 */

export type StopReason = "max_calls" | "daily_quota" | "quota_not_clearing" | "spend_cap" | "auth";

export class StopRun extends Error {
  // a plain field, not a "public" constructor parameter: node 22 type stripping
  // (how the script runs in the app image) does not support parameter properties
  reason: StopReason;
  constructor(reason: StopReason, detail = "") {
    super(`stopped: ${reason}${detail ? ` (${detail})` : ""}`);
    this.reason = reason;
  }
}

/** The day Google's requests-per-day counter is on (it resets at midnight Pacific). */
export function pacificDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/**
 * "daily" for a 429 that names a per-day quota (quotaId
 * GenerateRequestsPerDayPerProjectPerModel-FreeTier, or a per-day metric in
 * the message), "spend_cap" for OpenAI's 429 insufficient_quota, "auth" for
 * 401/403, "minute" for any other 429, "other" for everything else.
 */
export function quotaKind(e: any): "daily" | "spend_cap" | "auth" | "minute" | "other" {
  if (e?.status === 401 || e?.status === 403) return "auth";
  if (e?.status !== 429) return "other";
  if (e?.code === "insufficient_quota") return "spend_cap";
  const text = `${e?.message ?? ""} ${JSON.stringify(e?.errorDetails ?? "")}`;
  return /per[\s_-]?day|perday/i.test(text) ? "daily" : "minute";
}

/** Google's RetryInfo delay ("41s" / "1.5s") in ms, if the error has one. */
export function retryDelayMs(e: any): number | undefined {
  const details: any[] = Array.isArray(e?.errorDetails) ? e.errorDetails : [];
  for (const d of details) {
    const m = /^(\d+(?:\.\d+)?)s$/.exec(String(d?.retryDelay ?? ""));
    if (m) return Math.ceil(Number(m[1]) * 1000);
  }
  return undefined;
}

export interface GuardOptions {
  /** daily request budget; Infinity = no budget (offline checks only) */
  maxCalls: number;
  /** requests already sent today (from the previous runs' summary) */
  usedBefore?: number;
  /** requests per minute; undefined = no spacing (offline checks only) */
  rpm?: number;
  /** retries per call for per-minute 429 / 5xx / network errors */
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface GuardState {
  /** API requests sent in this run (successful and failed) */
  requests: number;
  retries: number;
  stopped: StopReason | null;
  stopDetail: string;
}

export function quotaGuard<T>(call: (prompt: string) => Promise<T>, o: GuardOptions) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const maxRetries = o.maxRetries ?? 5;
  const usedBefore = o.usedBefore ?? 0;
  const interval = o.rpm && o.rpm > 0 ? 60000 / o.rpm : 0;
  const state: GuardState = { requests: 0, retries: 0, stopped: null, stopDetail: "" };
  let nextAt = 0;

  const stop = (reason: StopReason, detail = ""): never => {
    if (!state.stopped) { state.stopped = reason; state.stopDetail = detail; }
    throw new StopRun(state.stopped, state.stopDetail);
  };

  async function complete(prompt: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (state.stopped) stop(state.stopped);
      // check and count in one synchronous step, so parallel workers cannot overshoot the budget
      if (usedBefore + state.requests >= o.maxCalls) stop("max_calls", `${usedBefore + state.requests} of ${o.maxCalls} requests used today`);
      state.requests++;
      if (interval) {
        const t = Math.max(now(), nextAt);
        nextAt = t + interval;
        const wait = t - now();
        if (wait > 0) await sleep(wait);
        if (state.stopped) { state.requests--; stop(state.stopped); } // another worker stopped while this one waited: nothing sent
      }
      try {
        return await call(prompt);
      } catch (e: any) {
        const kind = quotaKind(e);
        if (kind === "daily") stop("daily_quota", String(e?.message ?? "").slice(0, 160));
        if (kind === "spend_cap" || kind === "auth") stop(kind, String(e?.message ?? "").slice(0, 160));
        const status = e?.status ?? 0;
        const transient = kind === "minute" || status >= 500 || status === 0;
        if (!transient) throw e;
        if (attempt >= maxRetries) {
          if (kind === "minute") stop("quota_not_clearing", `429 after ${maxRetries} retries`);
          throw e;
        }
        state.retries++;
        await sleep(Math.max(retryDelayMs(e) ?? 0, 2000 * 2 ** attempt));
      }
    }
  }

  return { complete, state };
}
