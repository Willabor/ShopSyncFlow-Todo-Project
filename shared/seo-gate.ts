/**
 * The SEO write gate (D1 package: B + generator + gate).
 *
 * Every SEO value the app sends to Shopify passes through gateSeoWrite. A field
 * that breaks a rule is NOT written: Shopify keeps what it has (an empty field
 * stays empty), and one greppable line is logged per skipped field:
 *
 *   [SeoGate] skip product=<id> field=<title|description> rule=<code>[,<code>]
 *
 * Rules: the #22 content rules (no ALL CAPS emphasis, no promotional words, no
 * price/shipping/returns claims; fabric % and care are fine in SEO text), no
 * call to action ("Shop Now", "Buy Now", "!"), a maximum length, and no value
 * that was cut in the middle of a word.
 *
 * Plain, erasable TypeScript only (no enums, no parameter properties): the
 * repair dry run imports this file straight from Node 22 (type stripping).
 */
import { contentProblems, salesPointLength } from "./sales-point-rules.ts";

export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;

export type SeoField = "title" | "description";

export interface SeoValues {
  title?: string;
  description?: string;
}

/** What the value is checked against: the product it belongs to. */
export interface SeoContext {
  productId: string;
  title?: string | null;
  vendor?: string | null;
  description?: string | null;
}

/** Calls to action: not product facts, and Speedy's rules forbid them in SEO text. */
const CTA = /\b(?:shop|buy|order|get yours|grab yours|upgrade) (?:now|today)\b|^buy\b|!/i;

/** Short tokens that are complete on their own (sizes, abbreviations, numbers). */
const COMPLETE_SHORT = /^(?:[SML]|XL|X{2,5}L?|\d+X|[0-9]+|US|UK|LA|NY|OG|3D|HD|UV|II|IV|ID|TM|&)$/i;

function words(text: string | null | undefined): string[] {
  return (text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter(Boolean);
}

/**
 * Was the value cut in the middle of a word? Conservative on purpose: a false
 * skip leaves a good value off Shopify, so only clear cuts count. A value that
 * is merely at the maximum length is NOT cut, and trailing spaces or a final
 * full stop are fine. It is cut when:
 *  - it ends on a dangling separator ("Jeans -", "Tee |", "Fit,"), or
 *  - its last word is not a word of the product, but is the start of a word of
 *    the product's title or vendor ("... - Blac" where the title has "Black"), or
 *  - it sits exactly at the maximum and ends in a 1-2 letter fragment that is
 *    neither a product word nor a size/abbreviation ("...Modern Loose F").
 * Returns the fragment, or null.
 */
export function cutFragment(value: string, max: number, ctx: SeoContext): string | null {
  const v = value.trim();
  if (/\s[-–—|:&/]$|[,:|]$/.test(v)) return v.slice(-1);
  const last = v.split(/[\s\-–—|/]+/).pop() ?? "";
  if (!/^\p{L}+$/u.test(last)) return null; // ends in a number, punctuation, etc.
  const token = last.toLowerCase();
  const nameWords = new Set([...words(ctx.title), ...words(ctx.vendor)]);
  const allWords = new Set([...nameWords, ...words(ctx.description)]);
  if (allWords.has(token) || COMPLETE_SHORT.test(last)) return null;
  if ([...nameWords].some((w) => w.length > token.length && w.startsWith(token))) return last;
  if (salesPointLength(v) === max && token.length <= 2) return last;
  return null;
}

/** Rule codes this value breaks, e.g. ["promo:'Premium'", "length:63>60"]. Empty = OK. */
export function checkSeoField(field: SeoField, value: string, ctx: SeoContext): string[] {
  const max = field === "title" ? SEO_TITLE_MAX : SEO_DESCRIPTION_MAX;
  const v = value.trim();
  const codes: string[] = [];
  const len = salesPointLength(v);
  if (len > max) codes.push(`length:${len}>${max}`);
  const cut = cutFragment(value, max, ctx);
  if (cut !== null) codes.push(`cut:'${cut}'`);
  const brand = ctx.vendor ? [ctx.vendor] : [];
  for (const p of contentProblems(v, brand, { fabricAndCare: false })) codes.push(`${p.rule}:'${p.match}'`);
  const cta = v.match(CTA);
  if (cta) codes.push(`cta:'${cta[0]}'`);
  return codes;
}

/**
 * Keep only the fields that pass. Logs one [SeoGate] line per skipped field.
 * Returns null when nothing is left to write.
 */
export function gateSeoWrite(
  seo: SeoValues | null,
  ctx: SeoContext,
  log: (line: string) => void = (line) => console.warn(line)
): SeoValues | null {
  if (!seo) return null;
  const out: SeoValues = {};
  for (const field of ["title", "description"] as const) {
    const value = seo[field];
    if (!value) continue;
    const codes = checkSeoField(field, value, ctx);
    if (codes.length === 0) out[field] = value;
    else log(`[SeoGate] skip product=${ctx.productId} field=${field} rule=${codes.join(",")}`);
  }
  return Object.keys(out).length > 0 ? out : null;
}
