/**
 * Product description rules (THRDS walkthrough, 2026-12-09; Speedy #27504 a-d
 * plus additions): every fact in a description comes from OUR data. A section
 * without data is left out. The text is checked in code after the AI writes it.
 *
 * Plain, erasable TypeScript (no enums), usable from client and server.
 */
import { containsExactPhrase, normalizeForMatch } from "./title-rules";

/** OFF until Willabor decides: also show the full (x2) waist/hip next to a flat measurement. */
export const SHOW_FULL_CIRCUMFERENCE_DEFAULT = false;

export const FLAT_CAPTION = "Measurements taken flat, in inches.";

/* ------------------------------------------------------------------ */
/* Fit guidance                                                        */
/* ------------------------------------------------------------------ */

/** Sentences about where a chart came from - never customer text. */
const SOURCE_SENTENCE = /\bsource\b|\.(xlsx?|csv|png|jpe?g|pdf)\b|\bfactory\b|\bspec(s|ification)?\b|\bsheet\b|\b\d{4}-\d{2}-\d{2}\b/i;
const FLAT_SENTENCE = /\b(measured|measurements?|laid)\b[^.]*\bflat\b|\bflat\b[^.]*\b(in inches|measurements?)\b/i;

/**
 * The fit guidance a description may use, without the chart's source/file/factory
 * text, and whether the chart says its numbers are measured flat.
 * "Source: X.xlsx. THRDS Boys Stack Fit - Spec (Waimea factory sheet, 2023-03-07). All measurements flat in inches."
 *   -> { fit: "", measuredFlat: true }
 */
export function cleanFitGuidance(text?: string | null): { fit: string; measuredFlat: boolean } {
  const t = (text ?? "").trim();
  if (!t) return { fit: "", measuredFlat: false };
  const sentences = t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  let measuredFlat = false;
  const keep: string[] = [];
  for (const s of sentences) {
    if (FLAT_SENTENCE.test(s)) {
      measuredFlat = true;
      continue;
    }
    if (SOURCE_SENTENCE.test(s)) continue;
    keep.push(s);
  }
  return { fit: keep.join(" "), measuredFlat };
}

/** Does any chart text say the numbers are measured flat? */
export function chartSaysFlat(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => !!t && FLAT_SENTENCE.test(t.replace(/<[^>]*>/g, " ")));
}

/* ------------------------------------------------------------------ */
/* Size chart table: flat note                                         */
/* ------------------------------------------------------------------ */

const WAIST_OR_HIP = /\b(waist|hip)\b/i;

function cellText(cellHtml: string): string {
  return cellHtml.replace(/<[^>]*>/g, "").trim();
}

/**
 * Mark a flat-measured size table for customers who read only the number:
 *  - a <caption> "Measurements taken flat, in inches."
 *  - "(flat)" on every waist/hip label (column header or row label)
 *  - with showFull (switch, OFF by default): "11.75 (full 23.5)" in waist/hip cells.
 * Works for both layouts: measurements as columns (header row) or as rows (first cell).
 */
export function applyFlatNote(tableHtml: string, opts: { showFull?: boolean } = {}): string {
  const showFull = opts.showFull ?? SHOW_FULL_CIRCUMFERENCE_DEFAULT;
  let html = tableHtml;
  if (!/<caption\b/i.test(html)) {
    html = html.replace(/<table\b[^>]*>/i, (m) => `${m}\n  <caption>${FLAT_CAPTION}</caption>`);
  }

  const rows = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  if (rows.length === 0) return html;
  const cellRe = /(<t[hd]\b[^>]*>)([\s\S]*?)(<\/t[hd]>)/gi;

  const label = (inner: string) =>
    WAIST_OR_HIP.test(cellText(inner)) && !/\bflat\b/i.test(cellText(inner))
      ? inner.replace(/(\s*\((?:inches|in)\))?\s*$/i, (unit) => ` (flat)${unit}`)
      : inner;
  const full = (inner: string) => {
    const n = Number(cellText(inner));
    if (!showFull || !Number.isFinite(n) || cellText(inner) === "") return inner;
    const f = Math.round(n * 2 * 100) / 100;
    return `${inner} (full ${f})`;
  };

  // Columns: header row names the measurements.
  const headerCells = [...rows[0]!.matchAll(cellRe)].map((m) => cellText(m[2]));
  const flatCols = new Set(headerCells.map((t, i) => (WAIST_OR_HIP.test(t) ? i : -1)).filter((i) => i >= 0));

  const out = rows.map((row, r) => {
    let i = -1;
    const firstCell = [...row.matchAll(cellRe)][0];
    const rowLabelIsFlat = WAIST_OR_HIP.test(cellText(firstCell?.[2] ?? ""));
    return row.replace(cellRe, (_m, open, inner, close) => {
      i++;
      if (r === 0 && flatCols.has(i)) return `${open}${label(inner)}${close}`;
      if (r > 0 && flatCols.has(i)) return `${open}${full(inner)}${close}`;
      if (flatCols.size === 0 && rowLabelIsFlat) {
        return i === 0 ? `${open}${label(inner)}${close}` : `${open}${full(inner)}${close}`;
      }
      return `${open}${inner}${close}`;
    });
  });
  rows.forEach((row, k) => {
    html = html.replace(row, out[k]);
  });
  return html;
}

/* ------------------------------------------------------------------ */
/* Description check                                                   */
/* ------------------------------------------------------------------ */

/**
 * Fact words: each one is a claim about the product. A description may use one
 * only when our data (name, title, features, vendor text, enrichment, chart) has it.
 * Visible-in-photo words (ripped, distressed, stacked, colors) are not in this list.
 */
const FACT_WORDS: { word: RegExp; code: string }[] = [
  { word: /\bcotton\b/i, code: "fabric:'cotton'" },
  { word: /\bpolyester\b/i, code: "fabric:'polyester'" },
  { word: /\bdenim\b/i, code: "fabric:'denim'" },
  { word: /\b(spandex|elastane|lycra)\b/i, code: "fabric:'elastane'" },
  { word: /\bnylon\b/i, code: "fabric:'nylon'" },
  { word: /\bfleece\b/i, code: "fabric:'fleece'" },
  { word: /\bfrench terry\b/i, code: "fabric:'french terry'" },
  { word: /\bstretch(y)?\b/i, code: "fabric:'stretch'" },
  { word: /\bpockets?\b/i, code: "feature:'pockets'" },
  { word: /\bflexible\b/i, code: "feature:'flexible'" },
  { word: /\b(zip(per)?|button fly)\b/i, code: "feature:'closure'" },
  { word: /\b(drawstring|drawcord)\b/i, code: "feature:'drawstring'" },
  { word: /\bmachine wash|\bhand wash|\btumble dry|\bdry clean|\bwash cold|\bline dry|\bdo not bleach/i, code: "care:'washing'" },
  { word: /\btrue to (size|youth)|\bruns (small|large|big)|\broom to grow|\bsize (up|down)\b/i, code: "fit:'sizing claim'" },
  { word: /\bfactory\b|\bspec sheets?\b|\bofficial spec/i, code: "source:'factory/spec'" },
];

/**
 * One name per fact, so only true synonyms count as the same fact:
 * spandex = elastane = lycra, zipper = zip, stretchy = stretch, pockets = pocket,
 * drawcord = drawstring, runs big = runs large, spec sheets = spec sheet.
 * Different facts stay different: zip vs button fly, machine wash vs dry clean,
 * true to size vs runs small.
 */
export function canonFact(phrase: string): string {
  const p = phrase.toLowerCase().replace(/\s+/g, " ").trim();
  if (/^(spandex|elastane|lycra)$/.test(p)) return "elastane";
  if (p === "zipper") return "zip";
  if (p === "stretchy") return "stretch";
  if (p === "pockets") return "pocket";
  if (p === "drawcord") return "drawstring";
  if (p === "runs big") return "runs large";
  if (p === "spec sheets") return "spec sheet";
  return p;
}

/**
 * Fact words in a text that are not in our data (F4: the matched phrase itself,
 * every match). Used for descriptions and, since ChatDev's review, for titles:
 * an invented 'Denim' in a title is flagged on the title itself.
 */
export function factWordProblems(text: string, dataText: string): string[] {
  const data = dataText.toLowerCase();
  const out: string[] = [];
  for (const f of FACT_WORDS) {
    const all = new RegExp(f.word.source, "gi");
    const inData = new Set(Array.from(data.matchAll(all), (m) => canonFact(m[0])));
    for (const m of text.matchAll(all)) {
      if (!inData.has(canonFact(m[0]))) out.push(`${f.code.split(":")[0]}:'${m[0].toLowerCase()}' not in our data`);
    }
  }
  return Array.from(new Set(out));
}

export interface DescriptionContext {
  focusKeyword?: string | null;
  /** The selected product title; the description names the product by it. */
  selectedTitle?: string | null;
  /** The raw product name (e.g. "Boys Stacked Ripped Jeans"); must not replace the title. */
  productName?: string | null;
  brand?: string | null;
  /** All our data as text: features, vendor description, enrichment, chart fit guidance, material, care. */
  dataText: string;
  hasBrandData: boolean;
}

function plain(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The product name's core words without brand/division/color ("Stacked Ripped Jeans"). */
function coreName(productName: string, brand?: string | null): string {
  const drop = new Set([
    ...normalizeForMatch(brand ?? "").split(" "),
    "boys", "boy", "girls", "girl", "kids", "mens", "men", "womens", "women", "unisex", "youth",
  ]);
  return normalizeForMatch(productName.replace(/\([^)]*\)/g, " "))
    .split(" ")
    .filter((w) => w && !drop.has(w))
    .join(" ");
}

/** Rule codes the description breaks. Empty = it passes. */
export function checkDescription(html: string, ctx: DescriptionContext): string[] {
  const codes: string[] = [];
  // The size chart block is our data (a table of measurements), not AI prose.
  const prose = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<details\b[\s\S]*?<\/details>/gi, " ").replace(/<table\b[\s\S]*?<\/table>/gi, " ");
  const text = plain(prose);
  const data = ctx.dataText.toLowerCase();
  const kw = (ctx.focusKeyword ?? "").trim();

  if (!kw) codes.push("keyword:none-set");
  else {
    if (!containsExactPhrase(text, kw)) codes.push(`keyword:'${kw}' missing`);
    const firstP = plain((prose.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i) ?? ["", ""])[1] ?? "");
    if (containsExactPhrase(text, kw) && !containsExactPhrase(firstP, kw)) codes.push(`keyword:'${kw}' not in first paragraph`);
  }

  // The old product name instead of the selected title (e.g. "Stacked Ripped Jeans").
  if (ctx.selectedTitle && ctx.productName) {
    const core = coreName(ctx.productName, ctx.brand);
    if (core.split(" ").length >= 2 && !containsExactPhrase(ctx.selectedTitle, core) && containsExactPhrase(text, core)) {
      codes.push(`name:'${core}' instead of the title`);
    }
  }

  codes.push(...factWordProblems(text, data));

  if (!ctx.hasBrandData && /about the brand/i.test(text)) codes.push("brand:section without brand data");

  return Array.from(new Set(codes));
}

/** Plain-language text for a description rule code. */
export function describeDescriptionProblem(code: string): string {
  const [rule, rest = ""] = code.split(/:(.*)/s);
  switch (rule) {
    case "keyword":
      if (rest === "none-set") return "No focus keyword set";
      return rest.endsWith("not in first paragraph")
        ? `Focus keyword ${rest.replace(" not in first paragraph", "")} is not in the first paragraph`
        : `Focus keyword ${rest.replace(" missing", "")} is not in the text word for word`;
    case "name":
      return `Uses the product name ${rest.replace(" instead of the title", "")} instead of the selected title`;
    case "fabric":
    case "feature":
    case "care":
    case "fit":
    case "source":
      return `Invented ${rule}: ${rest}`;
    case "brand":
      return "About the Brand written without brand data";
    default:
      return code;
  }
}
