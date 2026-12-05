/**
 * Meta title / meta description generation with the SEO rules (D1 package).
 *
 * Same approach as #22's bullet points: generate, check every candidate with
 * the rules, and regenerate (up to 3 attempts) with the rejected text and the
 * reasons. Nothing is padded with adjectives and nothing is cut mid-word. Only
 * if no attempt produced a passing title is a too-long candidate cut at its
 * last whole word, and that is reported as a warning.
 *
 * The rules are the SEO gate's (shared/seo-gate.ts), so a value the generator
 * accepts is a value the publish path will write.
 */
import { checkSeoField, SEO_DESCRIPTION_MAX, SEO_TITLE_MAX } from "@shared/seo-gate";
import type { SeoContext } from "@shared/seo-gate";

export type CompleteFn = (prompt: string) => Promise<string>;

export const META_MAX_ATTEMPTS = 3;
export const META_TITLE_COUNT = 5;

export interface MetaTagsRequest {
  productName: string;
  /** The product title the user chose: correct spelling, base of the meta title */
  selectedTitle?: string;
  brand?: string;
  color?: string;
  category?: string;
  keyFeatures?: string[];
  vendorDescription?: string;
  targetKeyword?: string;
  gender?: string;
  googleCategory?: { name?: string; gender?: string } | null;
}

export interface MetaTagsResult {
  metaTitles: string[];
  metaDescription: string;
  warnings: string[];
}

/** Short tokens that stay in capitals even when the input is all caps. */
const KEEP_UPPER = new Set(["SS", "LS", "USA", "US", "UK", "NY", "LA", "NYC", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "2XL", "3XL", "4XL", "5XL", "OG", "3D", "HD", "UV", "II", "III", "IV", "NFL", "NBA", "MLB", "NHL", "BBC"]);
const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "so", "the", "to", "up", "yet", "with"]);

/**
 * Title Case that keeps model codes and abbreviations as written ("SS",
 * "DLXSV", "5950", "K-9"). Only when the whole text is in capitals (a QB name
 * like "SPEEDWAY SS TEE") are words lowered first, keeping known abbreviations
 * and words with digits.
 */
export function titleCaseKeepCodes(text: string): string {
  const allCaps = /[A-Z]/.test(text) && text === text.toUpperCase();
  const words = text.trim().split(/\s+/);
  return words.map((word, i) => {
    const hasDigit = /\d/.test(word);
    const isCaps = /[A-Z]/.test(word) && word === word.toUpperCase();
    if (isCaps && (!allCaps || KEEP_UPPER.has(word.replace(/[^A-Z0-9]/g, "")) || hasDigit)) return word;
    const lower = allCaps ? word.toLowerCase() : word;
    if (i > 0 && i < words.length - 1 && SMALL.has(lower.toLowerCase())) return lower.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join(" ");
}

/** Shorten to at most `max` characters at a word boundary; drop dangling separators. */
export function cutAtWord(text: string, max: number): string {
  const t = text.trim();
  if (Array.from(t).length <= max) return t;
  const head = Array.from(t).slice(0, max + 1).join("");
  const cut = head.slice(0, Math.max(head.lastIndexOf(" "), 0));
  return cut.replace(/[\s\-–—|:,&/]+$/, "").trim();
}

function context(req: MetaTagsRequest): SeoContext {
  return {
    productId: "generator",
    title: [req.selectedTitle, req.productName].filter(Boolean).join(" "),
    vendor: req.brand ?? null,
    description: req.vendorDescription ?? null,
  };
}

export function buildMetaPrompt(
  req: MetaTagsRequest,
  needTitles: number,
  needDescription: boolean,
  rejected: Array<{ text: string; problems: string[] }>
): string {
  const base = titleCaseKeepCodes(req.selectedTitle?.trim() || req.productName);
  const supplier = req.productName && req.selectedTitle && req.productName.trim() !== req.selectedTitle.trim()
    ? `- Supplier name (may contain typos; use it only for meaning, never for spelling): "${req.productName}"\n` : "";
  const gender = req.googleCategory?.gender || req.gender;
  const keyword = req.targetKeyword || base;
  const lines = [
    `You write SEO meta tags for a product page. We are an authorized retailer of this brand.`,
    ``,
    `Product data (the only facts you may use):`,
    `- Product title (correct spelling; base every meta title on it): "${base}"`,
    supplier.trimEnd(),
    req.brand ? `- Brand: ${req.brand}` : "",
    gender ? `- Gender: ${gender}` : "",
    req.color ? `- Color: ${titleCaseKeepCodes(req.color)}` : "",
    req.category ? `- Category: ${req.category}` : "",
    `- Focus keyword: ${keyword}`,
    req.keyFeatures?.length ? `- Features: ${req.keyFeatures.join("; ")}` : "",
    req.vendorDescription ? `- Vendor description: ${req.vendorDescription.slice(0, 400)}` : "",
    ``,
  ];
  if (needTitles > 0) {
    lines.push(
      `META TITLES: write ${needTitles} different title(s).`,
      `- At most ${SEO_TITLE_MAX} characters each (count every character). 45-${SEO_TITLE_MAX} is ideal, but a shorter correct title is better than filler.`,
      `- Start with the brand${req.brand ? ` "${req.brand}"` : ""}. Use the product name exactly as in the product title. Put the color near the end.`,
      `- Title Case. Keep model codes and abbreviations exactly as written (e.g. SS, DLXSV, 5950, XL). No words in ALL CAPS for emphasis.`,
      `- Do not add adjectives to fill space ("Modern", "Stylish", "Classic" only if the product data says so).`,
      `- Never end with a cut-off word or a dangling " - ".`,
      ``,
    );
  }
  if (needDescription) {
    lines.push(
      `META DESCRIPTION: write 1.`,
      `- At most ${SEO_DESCRIPTION_MAX} characters; 120-155 is ideal.`,
      `- Sentence case. Include the focus keyword in the first sentence. Name one concrete feature from the product data.`,
      ``,
    );
  }
  lines.push(
    `Not allowed anywhere: promotional words (premium, best, perfect, exclusive, guaranteed), calls to action ("Shop Now", "Buy Now", "Get yours today"), exclamation marks, prices, shipping, returns or discounts.`,
  );
  if (rejected.length > 0) {
    lines.push(``, `These were rejected last time. Do not repeat them; fix the reason:`);
    for (const r of rejected.slice(0, 8)) lines.push(`- "${r.text}" -> ${r.problems.join(", ")}`);
  }
  lines.push(``, `Return exactly this format and nothing else:`);
  for (let i = 1; i <= needTitles; i++) lines.push(`META_TITLE_${i}: <title>`);
  if (needDescription) lines.push(`META_DESCRIPTION: <description>`);
  return lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}

export function parseMetaResponse(text: string): { titles: string[]; description: string | null } {
  const clean = (s: string) => s.trim().replace(/^["'`*]+|["'`*]+$/g, "").trim();
  const titles = Array.from(text.matchAll(/^\s*META_TITLE_\d+:\s*(.+)$/gim)).map((m) => clean(m[1])).filter(Boolean);
  const d = /^\s*META_DESCRIPTION:\s*(.+)$/im.exec(text);
  return { titles, description: d ? clean(d[1]) || null : null };
}

export async function generateMetaTagsWithRules(req: MetaTagsRequest, complete: CompleteFn): Promise<MetaTagsResult> {
  const ctx = context(req);
  const titles: string[] = [];
  let description: string | null = null;
  const warnings: string[] = [];
  let rejected: Array<{ text: string; problems: string[] }> = [];
  const rejectedTitles: Array<{ text: string; problems: string[] }> = [];
  const rejectedDescriptions: Array<{ text: string; problems: string[] }> = [];

  for (let attempt = 1; attempt <= META_MAX_ATTEMPTS; attempt++) {
    const needTitles = META_TITLE_COUNT - titles.length;
    const needDescription = description === null;
    if (needTitles <= 0 && !needDescription) break;
    const parsed = parseMetaResponse(await complete(buildMetaPrompt(req, needTitles, needDescription, rejected)));
    rejected = [];
    for (const t of parsed.titles) {
      if (titles.length >= META_TITLE_COUNT) break;
      const problems = checkSeoField("title", t, ctx);
      if (problems.length === 0) { if (!titles.includes(t)) titles.push(t); }
      else { rejected.push({ text: t, problems }); rejectedTitles.push({ text: t, problems }); }
    }
    if (needDescription && parsed.description) {
      const problems = checkSeoField("description", parsed.description, ctx);
      if (problems.length === 0) description = parsed.description;
      else { rejected.push({ text: parsed.description, problems }); rejectedDescriptions.push({ text: parsed.description, problems }); }
    }
    if (rejected.length) console.log(`[Meta Tags] Attempt ${attempt}: rejected`, rejected.map((r) => `${r.text} -> ${r.problems.join(",")}`));
  }

  // Last resort, only for length: cut a too-long candidate at its last whole word
  const rescue = (field: "title" | "description", list: typeof rejectedTitles, max: number): string | null => {
    for (const r of list) {
      if (!r.problems.every((p) => p.startsWith("length:"))) continue;
      const cut = cutAtWord(r.text, max);
      if (cut && checkSeoField(field, cut, ctx).length === 0) return cut;
    }
    return null;
  };
  if (titles.length === 0) {
    const cut = rescue("title", rejectedTitles, SEO_TITLE_MAX);
    if (cut) {
      titles.push(cut);
      warnings.push(`No meta title met the rules after ${META_MAX_ATTEMPTS} attempts; one was shortened at the last whole word. Please check it.`);
    }
  }
  if (description === null) {
    description = rescue("description", rejectedDescriptions, SEO_DESCRIPTION_MAX);
    if (description) warnings.push(`The meta description was shortened at the last whole word. Please check it.`);
    else warnings.push(`No meta description met the SEO rules after ${META_MAX_ATTEMPTS} attempts. Please write one by hand.`);
  }
  if (titles.length === 0) {
    throw new Error(`The AI could not write a meta title that meets the SEO rules (max ${SEO_TITLE_MAX} characters, no promotional words or calls to action, no cut words). Please try again or write one by hand.`);
  }
  return { metaTitles: titles, metaDescription: description ?? "", warnings };
}
