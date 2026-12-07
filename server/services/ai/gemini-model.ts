/**
 * The ONE place that decides which Gemini model the app calls.
 *
 * Set GEMINI_DEFAULT_MODEL in the environment to choose another model (the
 * provider layer already read this variable; now every direct Gemini call
 * does too). Read at call time, so a changed .env applies after a restart.
 *
 * Default gemini-3.5-flash-lite: Google shut gemini-2.5-flash down on
 * 2026-12-01 and routes calls to it to gemini-3.5-flash-lite
 * (https://ai.google.dev/gemini-api/docs/deprecations). So this default keeps
 * today's behaviour; it only names the model instead of relying on routing.
 */
export const GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite";

export function geminiModel(): string {
  return process.env.GEMINI_DEFAULT_MODEL?.trim() || GEMINI_FALLBACK_MODEL;
}

/**
 * The same model on OpenRouter, for the fallbacks used when Gemini fails or
 * times out (text and vision). Derived from the one setting, so the fallback
 * runs the model the app runs.
 *
 * Deliberately NOT OPENROUTER_DEFAULT_MODEL: that variable belongs to the
 * generic OpenRouter provider and docker-compose defaults it to
 * moonshotai/kimi-k2.5, a thinking model these fallbacks must not use (it
 * spends the tokens on reasoning and returns empty content).
 */
export function openRouterGeminiModel(): string {
  return `google/${geminiModel()}`;
}
