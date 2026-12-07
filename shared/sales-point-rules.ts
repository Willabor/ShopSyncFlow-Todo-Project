/**
 * Rules for sales points (custom.custom_sales_point_1..5) — #22.
 *
 * One set of bullets serves every channel: Amazon bullet points (via
 * NexusSync, limit 500) and Google product_highlight (via a Merchant Center
 * supplemental feed, limit 150). So the strictest rule wins. Approved by
 * Willabor (Speedy's plan, steps 1-3):
 *   1. Max 150 characters. A bullet that is too long is regenerated, never cut.
 *   2. A 2-3 word Title Case header + ": ", then the benefit.
 *   3. No ALL CAPS for emphasis (abbreviations such as USA or XL are fine).
 *   4. No promotional words (premium, guaranteed, exclusive, best, perfect),
 *      no price, shipping, returns or guarantee claims.
 *   5. No fabric percentage ("60%" or spelled out, "100 percent") and no care
 *      instructions (Amazon has own fields).
 * Google disapproves products whose highlights use caps for emphasis or
 * promotional text, which is why rules 3-4 are hard rules, not style advice.
 */

export const SALES_POINT_MAX_CHARS = 150;

/**
 * Length as Google counts it: characters, not bytes and not UTF-16 units
 * ("é", "’" and an emoji are each one). Uses code points.
 */
export function salesPointLength(text: string): number {
  return Array.from(text).length;
}

/** Short all-caps tokens that are abbreviations, not emphasis. */
const ALLOWED_CAPS = new Set([
  "USA", "US", "UK", "NYC", "LA", "NY", "XS", "S", "M", "L", "XL", "XXL", "XXXL",
  "NFL", "NBA", "MLB", "NHL", "MLS", "NCAA", "UPF", "UV", "DWR", "YKK", "OG", "3D", "HD",
  "ID", "II", "III", "IV", "TM",
]);

/**
 * Brand names, acronyms and model codes that are written in capitals: the keep
 * list the rewrite load used (Speedy 2026-12-06, allowed_caps_keep.txt, 101
 * tokens, sha256 eb96d494ddb61fbc…). Colours, garment words, plain English and
 * team/city names were struck from it as emphasis risks.
 */
export const BRAND_CAPS_KEEP: readonly string[] = [
  "59FIFTY", "9FIFTY", "9FORTY", "39THIRTY", "EPTM", "KDNK", "KNDK", "GIII", "G-III", "LACOSTE", "SYIP",
  "THRDS", "THRT", "NFL", "NFL24", "MLB", "MLB24", "MLB25", "NBA", "NHL", "RIP&REPAIR", "BAWS", "REASON",
  "DLXSV", "DLXS", "DNA", "PSD", "XOXO", "YISM", "BLM", "BMR", "PKWY", "FILA", "GOAT", "LMB", "VIP", "KAPPA",
  "AND1", "OTC", "ONF18", "ONF19", "TRNG", "ASGW", "THC", "GCP", "ICNY", "8DSTRKT", "MEXDIA", "ATS", "GLTW",
  "NEYYAN", "JFK", "WSC", "HUF", "CRSP", "DGK", "BDU", "LSU", "2TONE", "49ERS", "DMX", "TZMA", "BKYS",
  "CINRED", "BKR", "APEX", "COOP", "UNC", "RJV", "LSB", "PRPS", "XLIX", "ATL", "SF-P", "FTC", "MAB", "NEO",
  "AOP", "FLC", "NYC", "GLBMSV", "RBDG", "HOUAST", "AOROSES", "CLM", "DBD", "PITPIR", "CHW", "BTS-25", "OMG",
  "FYPM", "P.O.P", "MVP", "TPH", "WDC", "RMX", "SAF49E", "HWT", "DTF", "STMNT", "USA",
];

/** "RIP&REPAIR" -> RIP, REPAIR: the caps check looks at single words. */
const capsParts = (w: string) => w.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
for (const t of BRAND_CAPS_KEEP) for (const p of [t.toUpperCase(), ...capsParts(t)]) ALLOWED_CAPS.add(p);

/** Size tokens such as XXL, XXX (as in "XXX-Large"), XXXXL. */
const SIZE_TOKEN = /^X{1,5}[SL]?$/;

const PROMO = /\b(premium|guarantee[sd]?|guaranteeing|exclusive(ly)?|best|perfect(ly)?)\b/i;
// Policy claims only: "returns to 90s roots" is fine, "free returns" is not
const COMMERCE = /(\$\s?\d|\bprices?\b|\bshipping\b|\bships (free|fast|today|in)\b|\b(free|easy|hassle[- ]free|\d+[- ]day) returns?\b|\breturn policy\b|\breturnable\b|\brefunds?\b|\bwarrant(y|ies)\b|\bon sale\b|\bsale price\b|\bdiscount)/i;
// "60%", "60 %", and spelled out: "100 Percent Cotton", "60 per cent", "one hundred percent"
const FABRIC_PCT = /(\d{1,3}(\.\d+)?\s?(%|-?\s?per\s?cent\b)|\bhundred[\s-]per\s?cent\b)/i;
// Care instructions only: "Iron Maiden artwork" is fine, "cool iron" is not
const CARE = /(machine[- ]wash|hand[- ]wash|tumble[- ]dry|dry[- ]clean|wash cold|line dry|do not bleach|non-chlorine bleach|do not iron|(warm|cool|low|hot) iron|iron on (low|medium|high)|iron inside out)/i;
// Header words: Title Case ("Comfortable"), short abbreviations ("NFL"),
// numbers with optional decimals/letters ("3D", "9Fifty", "2.0"), a single
// capital joined by a hyphen ("T-Shirt", "V-Neck", "A-Line"), letter-digit
// codes ("Y2K"), and small joiners.
const HEADER_WORD = String.raw`(?:[A-Z]-[A-Z][a-z]+|[A-Z][a-z]+|[A-Z][A-Z0-9]{1,3}|\d+(?:\.\d+)?[A-Za-z]*)`;
const HEADER = new RegExp(
  String.raw`^(${HEADER_WORD}(?:[ -](?:${HEADER_WORD}|and|of|for|to|in|on|with|&)){1,2}): \S`
);

/** Words that add nothing when they surround a brand name ("Authentic X streetwear"). */
const FILLER_WORDS = new Set([
  "authentic", "genuine", "original", "official", "part", "of", "the", "a", "an", "from", "by", "for",
  "brand", "brands", "streetwear", "lineup", "line", "collection", "apparel", "style", "styles",
  "clothing", "wear", "label", "gear", "piece", "item", "accessory", "accessories", "inc", "llc", "co",
]);

const plainWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Filler points that say nothing about the product. The rewrite load deleted
 * 119 of these (e.g. "3Forty Inc: Authentic 3Forty Inc streetwear", "Jordan
 * Craig: Part of the Jordan Craig streetwear lineup"). Not one of the 5 rules:
 * the generator rejects them so a slot is never filled with filler.
 */
export function fillerProblems(text: string, vendor?: string | null): string[] {
  const problems: string[] = [];
  const colon = text.indexOf(": ");
  const header = colon >= 0 ? text.slice(0, colon) : "";
  const body = colon >= 0 ? text.slice(colon + 2) : text;
  const brand = vendor ? plainWords(vendor) : "";
  if (brand && plainWords(header) === brand) problems.push("header is only the brand name");
  let rest = ` ${plainWords(body)} `;
  if (brand) rest = rest.split(` ${brand} `).join(" ");
  const left = rest.split(" ").filter((w) => w && !FILLER_WORDS.has(w));
  if (left.length === 0) problems.push('filler: says nothing beyond the brand name (e.g. "Authentic [brand] streetwear")');
  return problems;
}

export interface SalesPointCheck {
  ok: boolean;
  problems: string[];
  /** Advice that does not fail the bullet (e.g. it copies a description sentence) */
  warnings: string[];
}

/** Lower-case words only, so punctuation and spacing differences don't matter. */
function normalizeWords(text: string): string {
  return text.toLowerCase().replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * Does the bullet's benefit text (after the header) copy a sentence of the
 * description word for word? Google lists "don't repeat the description" as
 * best practice, not a disapproval rule, so this is a warning only.
 */
export function copiesDescriptionSentence(bullet: string, description: string): boolean {
  const body = normalizeWords(bullet.replace(/^[^:]{1,60}:\s*/, ""));
  if (body.split(" ").length < 6) return false;
  const sentences = description
    .replace(/<[^>]*>/g, " ")
    .split(/(?<=[.!?])\s+|\n+/)
    .map(normalizeWords)
    .filter((x) => x.split(" ").length >= 6);
  return sentences.some((sent) => sent.includes(body) || body.includes(sent));
}

/** One failed content rule: a short code for logs/counting, and the message. */
export interface ContentProblem {
  rule: "caps" | "promo" | "commerce" | "fabric" | "care";
  match: string;
  message: string;
}

/**
 * The content rules shared by sales points and SEO fields (#22 rules 3-5):
 * no ALL CAPS emphasis, no promotional words, no price/shipping/returns claims,
 * and (unless turned off) no fabric percentage or care instructions.
 */
export function contentProblems(
  text: string,
  allowedWords: readonly string[] = [],
  options: { fabricAndCare?: boolean } = {}
): ContentProblem[] {
  const t = text.trim();
  const out: ContentProblem[] = [];
  const allowed = new Set([...ALLOWED_CAPS, ...allowedWords.flatMap((w) => w.toUpperCase().split(/\s+/))]);
  const capsWords = (t.match(/\b[A-Z][A-Z'’]{2,}\b/g) || []).filter((w) => {
    const word = w.replace(/['’]S$/, "");
    return !allowed.has(word) && !SIZE_TOKEN.test(word);
  });
  if (capsWords.length > 0) {
    const list = Array.from(new Set(capsWords)).join(", ");
    out.push({ rule: "caps", match: list, message: `ALL CAPS words: ${list}` });
  }
  const promo = t.match(PROMO);
  if (promo) out.push({ rule: "promo", match: promo[0], message: `promotional word: "${promo[0]}"` });
  const commerce = t.match(COMMERCE);
  if (commerce) out.push({ rule: "commerce", match: commerce[0].trim(), message: `price/shipping/returns claim: "${commerce[0].trim()}"` });
  if (options.fabricAndCare !== false) {
    const pct = t.match(FABRIC_PCT);
    if (pct) out.push({ rule: "fabric", match: pct[0], message: "fabric percentage" });
    const care = t.match(CARE);
    if (care) out.push({ rule: "care", match: care[0], message: `care instruction: "${care[0]}"` });
  }
  return out;
}

/**
 * Check one sales point against the rules. `allowedWords` are extra words that
 * may appear in capitals, e.g. the brand ("DALCOW", "NIKE").
 */
export function checkSalesPoint(
  text: string,
  allowedWords: readonly string[] = [],
  description?: string | null
): SalesPointCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const t = text.trim();
  const len = salesPointLength(t);
  if (len > SALES_POINT_MAX_CHARS) problems.push(`too long (${len} > ${SALES_POINT_MAX_CHARS} characters)`);
  if (!HEADER.test(t)) problems.push('must start with a 2-3 word Title Case header and ": "');

  for (const p of contentProblems(t, allowedWords)) problems.push(p.message);

  if (description && copiesDescriptionSentence(t, description)) {
    warnings.push("copies a description sentence word for word");
  }

  return { ok: problems.length === 0, problems, warnings };
}
