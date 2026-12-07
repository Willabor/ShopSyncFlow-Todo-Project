/**
 * Rewrite one existing sales point to the #22 rules, keeping only its facts.
 *
 * Pure logic (no I/O): the batch script (scripts/rewrite-sales-points.ts) reads
 * the CSV, calls the model and writes the result file. Nothing here talks to
 * Shopify or the database.
 *
 * Per row:
 *   - old text empty                       -> flag "empty_old", no model call
 *   - old text already passes every rule   -> kept, flag "kept", no call. One
 *     ending full stop is removed (house style: rewrites never end with one,
 *     so kept rows match them). Not one of the five #22 rules.
 *   - otherwise up to REWRITE_MAX_ATTEMPTS model calls. A candidate is accepted
 *     only if it passes the #22 checker AND the fact guard (no fact that is not
 *     in the old text, the title or the vendor). Rejected candidates go back to
 *     the model with the reasons.
 *   - no candidate passes -> new_text stays EMPTY, the last candidate is kept
 *     in last_candidate for a person to read, flag says why. Never forced.
 */
import { checkSalesPoint, salesPointLength } from "./sales-point-rules.ts";

export const REWRITE_MAX_ATTEMPTS = 3;

export type CompleteFn = (prompt: string) => Promise<string>;

export interface RewriteInput {
  productId: string;
  key: string;
  vendor: string;
  title: string;
  oldText: string;
  /** Names written in capitals that are not emphasis (checker column) */
  allowedCaps: string[];
}

export type FactRule = "number" | "name" | "material" | "feature";

export interface NewFact {
  rule: FactRule;
  match: string;
}

export type RewriteFlag =
  | ""            // rewritten, passes everything
  | "kept"        // old text already passed; unchanged, no model call
  | "empty_old"   // nothing to rewrite
  | "nothing_left" // only fabric % / care in the old text; model returned NONE
  | "failed_rules" // no candidate passed the checker in 3 tries
  | "new_fact";   // the last candidate passed the checker but adds a fact

export interface RewriteResult {
  newText: string;
  lastCandidate: string;
  pass: boolean;
  failedRules: string[];
  warnings: string[];
  newFacts: NewFact[];
  attempts: number;
  flag: RewriteFlag;
  /** new_fact findings in every rejected candidate, for the run summary */
  rejectedFacts: NewFact[];
}

// ---------------------------------------------------------------------------
// Fact guard
// ---------------------------------------------------------------------------

/**
 * Material and feature words that are claims: if the rewrite has one and the
 * old text / title / vendor does not, the model invented it. Matched on stems
 * so "stretchy" and "stretch" count as the same fact.
 */
const MATERIAL_STEMS = [
  "cotton", "polyester", "spandex", "elastane", "lycra", "nylon", "rayon", "viscose", "linen",
  "wool", "merino", "cashmere", "silk", "leather", "suede", "denim", "fleece", "terry",
  "jersey", "twill", "canvas", "mesh", "velvet", "velour", "corduroy", "satin", "chiffon",
  "acrylic", "modal", "bamboo", "sherpa", "nubuck", "rubber", "metal", "steel", "brass",
  "gold", "silver", "faux", "vegan", "organic", "recycled",
];
const FEATURE_STEMS = [
  "waterproof", "water resistant", "water-resistant", "water repellent", "windproof",
  "breathab", "wick", "quick dry", "quick-dry", "insulat", "lined", "lining", "padded",
  "reversible", "adjustable", "wrinkle", "odor", "odour", "antimicrobial", "anti-",
  "uv", "upf", "sustainab", "eco", "handmade", "hand made", "made in", "imported",
  "stretch", "elastic", "pockets", "pocket", "hood", "zip", "zipper", "button",
  "drawstring", "machine", "washable", "lightweight", "heavyweight", "durable",
  "warm", "cooling", "thermal", "slim", "relaxed", "oversized", "loose", "fitted", "tapered",
];

/** Lower-case text with hyphens as spaces, so "water-resistant" = "water resistant". */
const words = (text: string) => text.toLowerCase().replace(/(?<=\p{L})-(?=\p{L})/gu, " ");

/** Word tokens without surrounding punctuation ("pants." -> "pants"). */
const tokens = (text: string) =>
  words(text).split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/['’]s$/, "")).filter(Boolean);

function hasStem(text: string, stem: string): boolean {
  // a word starting with the stem: "wick" matches "wicking", not "candlewick"
  const s = words(stem);
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tail = s.endsWith("-") || s.includes(" ") ? "" : "\\p{L}*";
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc}${tail}`, "iu").test(words(text));
}

/**
 * Facts in `newText` that none of the sources contain:
 *   number   - any number (sizes, counts, percentages, years)
 *   name     - a capitalised word inside the benefit text (a name or brand)
 *   material - a material word
 *   feature  - a feature/fit word
 * The header (before ": ") is checked for material/feature words only; header
 * words are capitalised by rule, so they are not "names".
 */
export function findNewFacts(newText: string, sources: string[], allowedCaps: string[] = []): NewFact[] {
  const src = sources.join(" ");
  const srcWords = new Set(tokens(src));
  const srcNumbers = new Set(src.match(/\d+(?:[.,/]\d+)*/g) ?? []);
  const facts: NewFact[] = [];
  const seen = new Set<string>();
  const add = (rule: FactRule, match: string) => {
    const k = `${rule}:${match.toLowerCase()}`;
    if (!seen.has(k)) { seen.add(k); facts.push({ rule, match }); }
  };

  for (const n of newText.match(/\d+(?:[.,/]\d+)*/g) ?? []) {
    if (!srcNumbers.has(n)) add("number", n);
  }

  const colon = newText.indexOf(": ");
  const body = colon >= 0 ? newText.slice(colon + 2) : newText;
  const caps = new Set(allowedCaps.map((c) => c.toLowerCase()));
  const bodyWords = body.split(/\s+/);
  bodyWords.forEach((w, i) => {
    // strip punctuation only: "3D" and "5XL" start with a digit and are not
    // names (their numbers are checked by the number rule)
    const word = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’-]+$/gu, "").replace(/['’]s$/i, "");
    if (!/^\p{Lu}/u.test(word)) return;
    if (i === 0) return; // first word of the benefit may be capitalised as a sentence start
    const lower = word.toLowerCase();
    // singular/plural of a source word is not a new name ("T-shirt" vs "T-Shirts")
    const inSource = (t: string) => srcWords.has(t) || srcWords.has(`${t}s`) || (t.endsWith("s") && srcWords.has(t.slice(0, -1)));
    if (caps.has(lower) || tokens(word).every(inSource)) return;
    if (/^(?:i|a)$/i.test(word)) return;
    add("name", word);
  });

  for (const stem of MATERIAL_STEMS) if (hasStem(newText, stem) && !hasStem(src, stem)) add("material", stem);
  for (const stem of FEATURE_STEMS) if (hasStem(newText, stem) && !hasStem(src, stem)) add("feature", stem);
  return facts;
}

export const factCode = (f: NewFact) => `new_fact:${f.rule}:'${f.match}'`;

// ---------------------------------------------------------------------------
// Prompt and parsing
// ---------------------------------------------------------------------------

export function buildRewritePrompt(row: RewriteInput, rejected: Array<{ text: string; problems: string[] }> = []): string {
  const lines = [
    `You rewrite one product sales point (used as an Amazon bullet and a Google product highlight).`,
    ``,
    `Product: ${row.title}`,
    row.vendor ? `Brand: ${row.vendor}` : "",
    `Old sales point: ${row.oldText.trim()}`,
    ``,
    `Rewrite the old sales point so it follows every rule:`,
    `1. Keep ONLY the facts in the old sales point. Do not add any material, feature, fit, number, name or claim that it does not state. Leaving something out is fine; adding is not.`,
    `2. Start with a 2-3 word header in Title Case, then a colon and a space, then the benefit. Example: "Relaxed Fit: Loose through the leg for easy movement"`,
    `3. At most 150 characters in total, counting spaces. Do not end with a full stop or other punctuation.`,
    `4. Remove fabric percentages (e.g. "60% cotton", "100 percent cotton") and care instructions (washing, drying, ironing, bleach) completely.`,
    `5. No words in ALL CAPS for emphasis (abbreviations like USA or XL, and the brand, are fine). No promotional words: premium, best, perfect, exclusive, guaranteed. No price, sale, shipping, returns, refund or warranty claims.`,
    `6. Plain text only: no emojis, quotes, symbols or HTML.`,
    ``,
    `If nothing is left after removing fabric percentages and care instructions, reply with exactly: NONE`,
  ];
  if (rejected.length) {
    lines.push(``, `Your previous rewrite(s) were rejected. Fix the reason; do not repeat them:`);
    for (const r of rejected.slice(-3)) lines.push(`- "${r.text}" -> ${r.problems.join("; ")}`);
  }
  lines.push(``, `Reply with the rewritten sales point only, on one line.`);
  return lines.filter((l) => l !== "").join("\n").replace(/\n(?=Rewrite the|If nothing|Your previous|Reply with)/g, "\n\n");
}

/**
 * House style (Speedy, 2026-12-06): no ending full stop. Removes exactly ONE
 * ending "." - an ellipsis ("...") and a dotted abbreviation at the end
 * ("U.S.", "e.g.") are left alone. No AI.
 */
export function stripEndingFullStop(text: string): string {
  if (/(?:^|[\s(])(?:\p{L}\.){2,}$/u.test(text)) return text; // U.S. / e.g.
  return text.replace(/(?<!\.)\.$/, "").trimEnd();
}

/** One line from the model; null for NONE. Never shortens the text. */
export function parseRewriteResponse(text: string): string | null {
  const line = text
    .replace(/```[a-z]*\n?|```/g, "")
    .split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";
  let t = line.replace(/^(?:rewritten(?: sales point)?|rewrite|answer)\s*:\s*/i, "").replace(/^[-*•]\s+/, "").trim();
  if (/^["'“].*["'”]$/.test(t)) t = t.slice(1, -1).trim();
  if (/^NONE\.?$/i.test(t)) return null;
  return stripEndingFullStop(t.replace(/\s+/g, " "));
}

// ---------------------------------------------------------------------------
// One row
// ---------------------------------------------------------------------------

function judge(text: string, row: RewriteInput): { problems: string[]; warnings: string[]; facts: NewFact[] } {
  const check = checkSalesPoint(text, [row.vendor, ...row.allowedCaps].filter(Boolean));
  const facts = findNewFacts(text, [row.oldText, row.title, row.vendor], row.allowedCaps);
  return { problems: check.problems, warnings: check.warnings, facts };
}

export async function rewriteSalesPoint(row: RewriteInput, complete: CompleteFn): Promise<RewriteResult> {
  const base = { lastCandidate: "", warnings: [] as string[], newFacts: [] as NewFact[], rejectedFacts: [] as NewFact[] };
  const old = row.oldText.trim();
  if (!old) return { ...base, newText: "", pass: false, failedRules: [], attempts: 0, flag: "empty_old" };

  const oldCheck = checkSalesPoint(old, [row.vendor, ...row.allowedCaps].filter(Boolean));
  if (oldCheck.ok) {
    const kept = stripEndingFullStop(old);
    const warnings = kept === old ? oldCheck.warnings : [...oldCheck.warnings, "ending full stop removed (house style)"];
    return { ...base, newText: kept, pass: true, failedRules: [], warnings, attempts: 0, flag: "kept" };
  }

  const rejected: Array<{ text: string; problems: string[] }> = [];
  const rejectedFacts: NewFact[] = [];
  let last: { text: string; problems: string[]; warnings: string[]; facts: NewFact[] } | null = null;
  let attempts = 0;
  while (attempts < REWRITE_MAX_ATTEMPTS) {
    attempts++;
    const candidate = parseRewriteResponse(await complete(buildRewritePrompt(row, rejected)));
    if (candidate === null) {
      return { ...base, rejectedFacts, newText: "", pass: false, failedRules: [], attempts, flag: "nothing_left" };
    }
    const j = judge(candidate, row);
    last = { text: candidate, ...j };
    if (j.problems.length === 0 && j.facts.length === 0) {
      return { ...base, rejectedFacts, newText: candidate, lastCandidate: candidate, pass: true, failedRules: [], warnings: j.warnings, attempts, flag: "" };
    }
    rejectedFacts.push(...j.facts);
    rejected.push({
      text: candidate,
      problems: [...j.problems, ...j.facts.map((f) => `adds "${f.match}", which the old text does not say`)],
    });
  }
  const l = last!;
  return {
    ...base,
    rejectedFacts,
    newText: "",
    lastCandidate: l.text,
    pass: false,
    failedRules: l.problems,
    warnings: l.warnings,
    newFacts: l.facts,
    attempts,
    flag: l.problems.length ? "failed_rules" : "new_fact",
  };
}

export { salesPointLength };
