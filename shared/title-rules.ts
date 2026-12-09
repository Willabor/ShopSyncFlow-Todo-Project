import { decodeEntities } from "./html-text";
/**
 * Product title rules (THRDS walkthrough, 2026-12-09, Willabor #32909:
 * "the focus keyword should be exactly as it is in the generation").
 *
 * One place for the title FORMAT (brand spelling, color style, max length) so a
 * format decision is a one-line change, and one checker that every generated
 * title passes through. Rule codes use the same "rule:'match'" form as
 * shared/seo-gate.ts (fix/seo-package) so both gates read alike.
 *
 * Plain, erasable TypeScript (no enums), usable from client and server.
 */

/** THE title format. Change here only. */
export const TITLE_FORMAT = {
  maxChars: 60,
  /** "dash" -> "... - Black", "paren" -> "... (Black)" */
  colorStyle: "dash" as "dash" | "paren",
  /** "asIs" keeps the vendor name as stored ("Thrds"); "upper" -> "THRDS" */
  brandCase: "asIs" as "asIs" | "upper",
  /** the brand must be within the first N words */
  brandWithinWords: 3,
};

export type Division = "men" | "women" | "boys" | "girls" | "kids" | "unisex";

const DIVISION_WORDS: Record<Division, string[]> = {
  men: ["men", "mens", "man", "male"],
  women: ["women", "womens", "woman", "ladies", "female"],
  boys: ["boys", "boy"],
  girls: ["girls", "girl"],
  kids: ["kids", "kid", "youth", "children", "childrens", "toddler"],
  unisex: ["unisex"],
};

/** The word a title uses for each division. */
const DIVISION_LABEL: Record<Division, string> = {
  men: "Men's",
  women: "Women's",
  boys: "Boys",
  girls: "Girls",
  kids: "Kids",
  unisex: "Unisex",
};

export function normalizeForMatch(s: string): string {
  return decodeEntities(s)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function divisionOfWord(w: string): Division | null {
  for (const [d, list] of Object.entries(DIVISION_WORDS) as [Division, string[]][]) {
    if (list.includes(w)) return d;
  }
  return null;
}

/**
 * The product's division from OUR data only: product type first ("Boys-Bottoms-Jeans"),
 * then the product name. Never a default: unknown stays null.
 */
export function productDivisionFromData(productType?: string | null, productName?: string | null): Division | null {
  for (const src of [productType, productName]) {
    if (!src) continue;
    for (const w of normalizeForMatch(src).split(" ")) {
      const d = divisionOfWord(w);
      if (d) return d;
    }
  }
  return null;
}

/**
 * The division a title uses: our product type / name first; a Google category
 * gender only when it is Men, Women or Unisex. Never a "Unisex" default.
 */
export function titleDivision(params: {
  productType?: string | null;
  productName?: string | null;
  googleCategory?: { gender?: string | null } | null;
  gender?: string | null;
}): Division | null {
  const fromData = productDivisionFromData(params.productType, params.productName);
  if (fromData) return fromData;
  const g = params.googleCategory?.gender || params.gender;
  if (g === "Men") return "men";
  if (g === "Women") return "women";
  if (g === "Unisex") return "unisex";
  return null;
}

export function divisionLabel(d: Division | null): string | null {
  return d ? DIVISION_LABEL[d] : null;
}

export function formatTitleBrand(brand: string): string {
  return TITLE_FORMAT.brandCase === "upper" ? brand.toUpperCase() : brand;
}

/** The color as it must end the title, e.g. " - Black" or " (Black)". Empty when no color. */
export function formatTitleColorSuffix(color?: string | null): string {
  const c = (color ?? "").trim();
  if (!c || /^(n\/?a|none|unknown|-+)$/i.test(c)) return ""; // Content Studio uses "N/A" for no color
  const tc = c.toLowerCase().replace(/\b\p{L}/gu, (m) => m.toUpperCase());
  return TITLE_FORMAT.colorStyle === "paren" ? ` (${tc})` : ` - ${tc}`;
}

/** True when the title contains the phrase word for word, back to back (case and punctuation ignored). */
export function containsExactPhrase(title: string, phrase: string): boolean {
  const p = normalizeForMatch(phrase);
  if (!p) return false;
  return ` ${normalizeForMatch(title)} `.includes(` ${p} `);
}

export interface TitleContext {
  focusKeyword?: string | null;
  brand?: string | null;
  color?: string | null;
  division: Division | null;
  /** Words of the product name are never a wrong gender word ("Spider Man Tee"). */
  productName?: string | null;
}

/** Rule codes the title breaks. Empty = the title passes. */
export function checkProductTitle(title: string, ctx: TitleContext): string[] {
  const t = title.trim();
  const codes: string[] = [];
  const kw = (ctx.focusKeyword ?? "").trim();

  if (!kw) codes.push("keyword:none-set");
  else if (!containsExactPhrase(t, kw)) codes.push(`keyword:'${kw}' missing`);

  const len = [...t].length;
  if (len > TITLE_FORMAT.maxChars) codes.push(`length:${len}>${TITLE_FORMAT.maxChars}`);

  if (ctx.brand) {
    const firstWords = normalizeForMatch(t).split(" ").slice(0, TITLE_FORMAT.brandWithinWords + normalizeForMatch(ctx.brand).split(" ").length - 1).join(" ");
    if (!` ${firstWords} `.includes(` ${normalizeForMatch(ctx.brand)} `)) codes.push(`brand:'${ctx.brand}' not first`);
  }

  const suffix = formatTitleColorSuffix(ctx.color);
  if (suffix && !t.toLowerCase().endsWith(suffix.toLowerCase())) codes.push(`color:'${suffix.trim()}' not last`);

  // A division word the product does not have (e.g. "Unisex" or "Men's" on a Boys product).
  const nameWords = new Set(normalizeForMatch(ctx.productName ?? "").split(" "));
  for (const w of normalizeForMatch(t).split(" ")) {
    if (nameWords.has(w) && w !== "unisex") continue;
    const d = divisionOfWord(w);
    if (d && d !== ctx.division && !(d === "kids" && (ctx.division === "boys" || ctx.division === "girls"))) {
      codes.push(`gender:'${w}'`);
      break;
    }
  }
  return codes;
}

export interface CheckedTitle {
  title: string;
  problems: string[];
}

export function checkTitles(titles: string[], ctx: TitleContext): CheckedTitle[] {
  return titles.map((title) => ({ title, problems: checkProductTitle(title, ctx) }));
}

/** Plain-language text for a rule code, for the editor. */
export function describeTitleProblem(code: string): string {
  const [rule, rest = ""] = code.split(/:(.*)/s);
  switch (rule) {
    case "keyword":
      return rest === "none-set" ? "No focus keyword set" : `Focus keyword ${rest.replace(" missing", "")} is not in the title word for word`;
    case "length":
      return `Too long (${rest.replace(">", " characters, max ")})`;
    case "brand":
      return `Brand ${rest}`;
    case "color":
      return `Color ${rest}`;
    case "gender":
      return `Wrong gender word ${rest}`;
    case "fabric":
    case "feature":
    case "care":
    case "fit":
    case "source":
      return `Invented ${rule}: ${rest}`;
    default:
      return code;
  }
}
