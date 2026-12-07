/**
 * The app's backup AI: when Gemini answers with a quota / rate-limit /
 * overload error, the features retry once on OpenAI (Willabor 2026-12-07,
 * "switch the openrouter backup to the OpenAI key"). Gemini stays the main AI.
 *
 *   - Key: OPENAI_BACKUP_API_KEY (production .env), a DEDICATED name: the AI
 *     settings pages read OPENAI_API_KEY, and this key may serve only the
 *     Gemini-quota backup (ChatDev, 2026-12-07). Sent only in the Authorization
 *     header; error messages are cleaned of anything key-shaped.
 *   - Model: openAiBackupModel() = OPENAI_BACKUP_MODEL, default gpt-6-luna.
 *   - reasoning_effort "none" on every request: gpt-6 models default to
 *     "medium", and reasoning tokens are billed as output.
 *   - Text and vision (image + text) use the same Chat Completions endpoint.
 */

export const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
export const OPENAI_BACKUP_DEFAULT_MODEL = "gpt-6-luna";
const BACKUP_TIMEOUT_MS = 30_000;

/** The backup model, read at call time (a changed .env applies after a restart). */
export function openAiBackupModel(): string {
  return process.env.OPENAI_BACKUP_MODEL?.trim() || OPENAI_BACKUP_DEFAULT_MODEL;
}

export function isBackupConfigured(): boolean {
  return Boolean(process.env.OPENAI_BACKUP_API_KEY?.trim());
}

export const BACKUP_NOT_CONFIGURED = "OpenAI backup not configured. Set OPENAI_BACKUP_API_KEY in environment.";

/** Throws "<reason> and no OpenAI backup configured ..." when there is no key. */
export function verifyBackup(reason: string): void {
  if (!isBackupConfigured()) {
    throw new Error(`${reason} and no OpenAI backup configured. Set OPENAI_BACKUP_API_KEY in environment.`);
  }
}

/**
 * Check if an error is a Gemini quota/rate-limit/overload error
 */
export function isGeminiQuotaError(error: any): boolean {
  const msg = error?.message || '';
  return msg.includes('429') || msg.includes('quota') || msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Daily Limit') || msg.includes('503') || msg.includes('overloaded') ||
    msg === 'GEMINI_TIMEOUT';
}

/** Anything that looks like an API key ("sk-...", including masked forms) is replaced. */
export const hideKeys = (s: string) => s.replace(/\bsk-[\w*.\-]+/g, "sk-(hidden)");

type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

async function callOpenAi(content: string | ContentPart[], maxTokens: number, label: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const apiKey = process.env.OPENAI_BACKUP_API_KEY?.trim();
  if (!apiKey) throw new Error(BACKUP_NOT_CONFIGURED);

  const model = openAiBackupModel();
  console.log(`[OpenAI backup${label}] model=${model}, max_completion_tokens=${maxTokens}`);

  let response: Response;
  try {
    response = await fetchFn(OPENAI_CHAT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content }],
        reasoning_effort: "none",
        max_completion_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(BACKUP_TIMEOUT_MS),
    });
  } catch (e: any) {
    throw new Error(hideKeys(`OpenAI backup request failed: ${e?.message ?? e}`));
  }

  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data?.error?.code ?? data?.error?.type ?? "";
    throw new Error(hideKeys(`OpenAI API error ${response.status}${code ? ` ${code}` : ""}: ${data?.error?.message ?? response.statusText ?? ""}`).slice(0, 300));
  }
  const text = String(data?.choices?.[0]?.message?.content ?? "");
  if (!text) console.warn(`[OpenAI backup${label}] empty content. finish_reason:`, data?.choices?.[0]?.finish_reason);
  const reasoning = data?.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
  if (reasoning > 0) console.warn(`[OpenAI backup${label}] ${reasoning} reasoning tokens billed despite reasoning_effort none`);
  return text;
}

/** Backup for a text prompt. */
export function callBackupText(prompt: string, maxTokens: number = 2000, fetchFn?: typeof fetch): Promise<string> {
  return callOpenAi(prompt, maxTokens, "", fetchFn);
}

/** Backup for a vision prompt (one image + text). */
export function callBackupVision(
  imageBase64: string,
  mimeType: string,
  prompt: string,
  maxTokens: number = 8192,
  fetchFn?: typeof fetch,
): Promise<string> {
  return callOpenAi(
    [
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
      { type: "text", text: prompt },
    ],
    maxTokens,
    " vision",
    fetchFn,
  );
}
