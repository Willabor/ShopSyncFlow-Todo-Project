/**
 * OpenAI backup for Gemini quota errors (Willabor 2026-12-07). Fake fetch:
 * no network, no key, no paid call.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  callBackupText, callBackupVision, openAiBackupModel, isBackupConfigured, verifyBackup,
  OPENAI_CHAT_URL, OPENAI_BACKUP_DEFAULT_MODEL, BACKUP_NOT_CONFIGURED,
} from "../utils/ai-backup";

const FAKE_KEY = "sk-test-NOT-A-REAL-KEY-0000";
const ok = (content: string, usage: object = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage }), { status: 200 });

describe("OpenAI backup", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_BACKUP_MODEL;
    process.env.OPENAI_BACKUP_API_KEY = FAKE_KEY;
  });
  afterEach(() => { process.env = { ...saved }; });

  it("text: reasoning_effort none, the backup model, key only in the Authorization header", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => ok("A: b"));
    await expect(callBackupText("PROMPT", 500, fetchFn)).resolves.toBe("A: b");
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(OPENAI_CHAT_URL);
    const body = JSON.parse(init.body);
    expect(body).toEqual({ model: "gpt-6-luna", messages: [{ role: "user", content: "PROMPT" }], reasoning_effort: "none", max_completion_tokens: 500 });
    expect(init.headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(init.body).not.toContain(FAKE_KEY);
  });

  it("vision: one image part (data URL) and one text part, also reasoning_effort none", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => ok("alt text"));
    await callBackupVision("QUJD", "image/png", "Describe", 500, fetchFn);
    const body = JSON.parse(fetchFn.mock.calls[0][1].body);
    expect(body.reasoning_effort).toBe("none");
    expect(body.messages[0].content).toEqual([
      { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } },
      { type: "text", text: "Describe" },
    ]);
  });

  it("the model is one setting: OPENAI_BACKUP_MODEL, default gpt-6-luna", async () => {
    expect(openAiBackupModel()).toBe(OPENAI_BACKUP_DEFAULT_MODEL);
    expect(OPENAI_BACKUP_DEFAULT_MODEL).toBe("gpt-6-luna");
    process.env.OPENAI_BACKUP_MODEL = " gpt-6.1-terra ";
    const fetchFn = vi.fn().mockImplementation(async () => ok("x"));
    await callBackupText("p", 10, fetchFn);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body).model).toBe("gpt-6.1-terra");
  });

  it("reads ONLY OPENAI_BACKUP_API_KEY: OPENAI_API_KEY alone (the AI settings pages' key) is not a backup key", async () => {
    delete process.env.OPENAI_BACKUP_API_KEY;
    process.env.OPENAI_API_KEY = FAKE_KEY;
    const fetchFn = vi.fn();
    expect(isBackupConfigured()).toBe(false);
    await expect(callBackupText("p", 10, fetchFn)).rejects.toThrow(BACKUP_NOT_CONFIGURED);
    await expect(callBackupVision("QUJD", "image/png", "p", 10, fetchFn)).rejects.toThrow(/OPENAI_BACKUP_API_KEY/);
    expect(() => verifyBackup("Gemini quota exceeded")).toThrow("Gemini quota exceeded and no OpenAI backup configured. Set OPENAI_BACKUP_API_KEY in environment.");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("verifyBackup only checks the variable: it makes no call", () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect(() => verifyBackup("x")).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("an API error carries the status and code; nothing key-shaped survives", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => new Response(JSON.stringify({
      error: { code: "invalid_api_key", message: "Incorrect API key provided: sk-proj-ab***********YrUA." },
    }), { status: 401 }));
    const e: any = await callBackupText("p", 10, fetchFn).catch((x) => x);
    expect(e.message).toMatch(/^OpenAI API error 401 invalid_api_key/);
    expect(e.message).not.toMatch(/sk-proj|YrUA/);
  });
});

describe("no OpenRouter fallback is left in the server code", () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "__tests__" || f === "providers" ? [] : walk(p);
    return p.endsWith(".ts") ? [p] : [];
  });
  it("no openrouter.ai URL, OPENROUTER_API_KEY or openrouter-fallback import outside the AI settings providers", () => {
    const root = join(__dirname, "..");
    const hits = walk(root)
      .filter((p) => !/services[\\/]ai[\\/](ai-client-factory|provider-registry)\.ts$/.test(p))
      .filter((p) => /openrouter\.ai|OPENROUTER_API_KEY|openrouter-fallback/.test(readFileSync(p, "utf8")));
    expect(hits).toEqual([]);
  });
});
