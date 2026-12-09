/**
 * Focus-keyword choice from Google Keyword Planner numbers (walkthrough C6/C7, 2026-12-09).
 *
 * Rules (Gamal's Planner check, #1825 in marketing/google-ads):
 *  (a) a bare brand word is never a candidate: a keyword must name the product
 *      type (jeans, tee, ...) and have at least 2 words;
 *  (b) "no data" from Planner is UNKNOWN (null), never 0, and never wins on volume;
 *  (c) only candidates that name the product type are compared, so one short
 *      brand word is never ranked against long-tail terms;
 *  plus: close variants Planner folded together (boys jeans = boy jeans,
 *  thrds = threads) show identical numbers. Only texts that are close (same
 *  words after singular/brand removal, or the brand word swapped) AND have
 *  identical numbers form a group; ONE member of the group is kept and only
 *  the others are marked "merged-variant" (ChatDev R1, review of 33e23e4).
 *  Different words with equal bucket numbers (210 / 210) are not a merge.
 *  When the keeper is a Planner idea that is NOT a seed (e.g. "threads stacked
 *  jeans" over the seed "thrds stacked jeans"), no member of that group stays a
 *  candidate. That is intended (Gamal's brand-variant rule), not a bug;
 *  and a keyword naming another division (mens on a Boys product) is not used.
 *
 * Pure functions, no API calls - the caller passes the Planner results in.
 */

export type Division = "men" | "women" | "boys" | "girls" | "kids";

export interface PlannerMetric {
  keyword: string;
  monthlySearches: number;
  noData?: boolean; // Planner gave no number for this keyword
  competition?: "LOW" | "MEDIUM" | "HIGH" | "UNSPECIFIED";
  competitionIndex?: number;
  lowTopPageBid?: number;
  highTopPageBid?: number;
  keywordType?: "short-tail" | "long-tail" | "ultra-long-tail";
}

export type ExclusionReason = "bare-brand" | "no-product-type" | "other-division" | "merged-variant";

export interface ScoredKeyword extends PlannerMetric {
  noData: boolean;
  excluded?: ExclusionReason;
  mergedWith?: string;
}

export interface KeywordChoice {
  recommended: string;
  /** monthly searches of the winner; null when the winner has no data */
  recommendedScore: number | null;
  confidence: "high" | "medium" | "low";
  variations: ScoredKeyword[];
  reason: string;
}

const DIVISION_WORDS: Record<Division, string[]> = {
  men: ["men", "mens", "man", "male"],
  women: ["women", "womens", "woman", "ladies", "female"],
  boys: ["boys", "boy"],
  girls: ["girls", "girl"],
  kids: ["kids", "kid", "youth", "children", "childrens", "toddler", "toddlers"],
};

// Product-type nouns, singular form. Plural "s" is stripped before lookup.
const TYPE_WORDS = new Set([
  "jean", "pant", "jogger", "short", "sweatpant", "trouser", "chino", "legging", "overall", "cargo",
  "tee", "t-shirt", "tshirt", "shirt", "polo", "tank", "top", "hoodie", "sweatshirt", "crewneck", "sweater", "cardigan",
  "jacket", "coat", "vest", "parka", "windbreaker", "puffer", "tracksuit",
  "hat", "cap", "beanie", "snapback", "fitted", "bucket",
  "boxer", "brief", "underwear", "sock",
  "shoe", "sneaker", "boot", "slide", "sandal",
  "belt", "bag", "backpack", "wallet",
  "dress", "skirt", "set",
]);

export function normalizeKeyword(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(s: string): string[] {
  return normalizeKeyword(s).split(" ").filter(Boolean);
}

function singular(w: string): string {
  if (w === "jeans") return "jean";
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

export function isTypeWord(w: string): boolean {
  return TYPE_WORDS.has(singular(w));
}

function divisionOfWord(w: string): Division | null {
  for (const [d, list] of Object.entries(DIVISION_WORDS) as [Division, string[]][]) {
    if (list.includes(w)) return d;
  }
  return null;
}

/** The product's division from its name first, then the Google category gender. */
export function productDivision(productName: string, gender?: string | null): Division | null {
  for (const w of words(productName)) {
    const d = divisionOfWord(w);
    if (d) return d;
  }
  const g = (gender || "").toLowerCase();
  if (g.includes("female") || g.includes("women")) return "women";
  if (g.includes("male") || g.includes("men")) return "men";
  return null;
}

/** Product-type words found in the product name (and category), singular. */
export function productTypeWords(productName: string, ...more: (string | undefined | null)[]): string[] {
  const found = new Set<string>();
  for (const src of [productName, ...more]) {
    if (!src) continue;
    for (const w of words(src)) if (isTypeWord(w)) found.add(singular(w));
  }
  return Array.from(found);
}

/**
 * Non-brand search terms to test next to the AI's branded ones, built from the
 * product name: "<division> <type>", "<style> <type>", "<division> <style> <type>".
 * E.g. "THRDS Boys Stacked Ripped Jeans (Black)" -> boys jeans, stacked jeans,
 * ripped jeans, boys stacked jeans.
 */
export function genericSeeds(productName: string, brand?: string, colorWords: string[] = []): string[] {
  const brandWords = new Set(brand ? words(brand) : []);
  const color = new Set(colorWords.map((c) => normalizeKeyword(c)));
  const ws = words(productName.replace(/\([^)]*\)/g, " "));
  const typeIdx = ws.findIndex((w) => isTypeWord(w));
  if (typeIdx < 0) return [];
  const type = ws[typeIdx];
  const div = ws.find((w) => divisionOfWord(w));
  const styles = ws
    .slice(0, typeIdx)
    .filter((w) => !brandWords.has(w) && !divisionOfWord(w) && !color.has(w) && w.length > 2 && !isTypeWord(w));
  const out: string[] = [];
  if (div) out.push(`${div} ${type}`);
  for (const s of styles.slice(0, 2)) out.push(`${s} ${type}`);
  if (div && styles[0]) out.push(`${div} ${styles[0]} ${type}`);
  return Array.from(new Set(out));
}

function sameNumbers(a: PlannerMetric, b: PlannerMetric): boolean {
  return (
    a.monthlySearches === b.monthlySearches &&
    (a.competitionIndex ?? 0) === (b.competitionIndex ?? 0) &&
    (a.lowTopPageBid ?? 0) === (b.lowTopPageBid ?? 0) &&
    (a.highTopPageBid ?? 0) === (b.highTopPageBid ?? 0)
  );
}

/** Close texts: same singular words without the brand, or one word swapped where one side is the brand. */
function closeTexts(a: string, b: string, brandWords: Set<string>): boolean {
  const isBrand = (w: string) => brandWords.has(w) || brandWords.has(w + "s");
  const ra = words(a), rb = words(b);
  const nb = (ws: string[]) => ws.filter((w) => !isBrand(w)).map(singular).join(" ");
  if (nb(ra) === nb(rb)) return true;
  if (ra.length !== rb.length) return false;
  const diff = ra.map((_, i) => i).filter((i) => singular(ra[i]) !== singular(rb[i]));
  return diff.length === 1 && (isBrand(ra[diff[0]]) || isBrand(rb[diff[0]]));
}

/**
 * Score the tested keywords (seeds) with Planner's results and pick the focus keyword.
 * `ideas` may hold more than the seeds (Planner adds its own ideas); those are only
 * used to detect folded close variants, never as candidates.
 */
export function chooseFocusKeyword(
  seeds: string[],
  ideas: PlannerMetric[],
  opts: { brand?: string; typeWords: string[]; division: Division | null },
): KeywordChoice {
  const brandWords = new Set(opts.brand ? words(opts.brand) : []);
  const types = new Set(opts.typeWords.map(singular));
  const byText = new Map<string, PlannerMetric>();
  for (const i of ideas) {
    const k = normalizeKeyword(i.keyword);
    if (k && !byText.has(k)) byText.set(k, i);
  }

  const seedKeys = seeds.map(normalizeKeyword);
  const isBrand = (w: string) => brandWords.has(w) || brandWords.has(w + "s");
  const keepRank = (text: string) => {
    const ws = words(text);
    const kept = ws.filter((w) => types.has(singular(w)) || isTypeWord(w) || divisionOfWord(w)).length;
    const seedIdx = seedKeys.indexOf(normalizeKeyword(text));
    // more type/division words, no brand word, a seed, earlier seed, shorter
    return [-kept, ws.some(isBrand) ? 1 : 0, seedIdx < 0 ? 1 : 0, seedIdx < 0 ? 1e9 : seedIdx, text.length];
  };
  const better = (a: string, b: string) => {
    const ra = keepRank(a), rb = keepRank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return false;
  };

  const seen = new Set<string>();
  const variations: ScoredKeyword[] = [];
  for (const seed of seeds) {
    const key = normalizeKeyword(seed);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const m = byText.get(key);
    const scored: ScoredKeyword = m
      ? { ...m, keyword: seed, noData: !!m.noData }
      : { keyword: seed, monthlySearches: 0, noData: true };

    const ws = words(seed);
    const nonBrand = ws.filter((w) => !brandWords.has(w));
    const hasType = ws.some((w) => types.has(singular(w)) || (types.size === 0 && isTypeWord(w)));
    const otherDivision = ws.map(divisionOfWord).find((d) => d && opts.division && d !== opts.division && !(d === "kids" && (opts.division === "boys" || opts.division === "girls")));

    if (nonBrand.length === 0) scored.excluded = "bare-brand";
    else if (!hasType || ws.length < 2) scored.excluded = "no-product-type";
    else if (otherDivision) scored.excluded = "other-division";
    else if (!scored.noData && scored.monthlySearches > 0) {
      // The folded group: close texts with identical numbers. Keep the best one.
      let keeper = seed;
      for (const [k, other] of byText) {
        if (k === key || other.noData || !sameNumbers(other, scored)) continue;
        if (!closeTexts(seed, other.keyword, brandWords)) continue;
        if (better(other.keyword, keeper)) keeper = other.keyword;
      }
      if (keeper !== seed) {
        scored.excluded = "merged-variant";
        scored.mergedWith = keeper;
      }
    }
    variations.push(scored);
  }

  const eligible = variations.filter((v) => !v.excluded);
  const known = eligible.filter((v) => !v.noData).sort((a, b) => b.monthlySearches - a.monthlySearches);

  let winner: ScoredKeyword | undefined = known[0];
  let reason: string;
  if (winner) {
    reason = `Highest Keyword Planner volume among ${eligible.length} keywords that name the product type.`;
  } else if (eligible.length > 0) {
    winner = eligible[0];
    reason = "Keyword Planner has no data for any keyword that names the product type; the most specific one is suggested. Volume unknown.";
  } else {
    reason = "No tested keyword names the product type; nothing reliable to suggest.";
  }

  const score = winner && !winner.noData ? winner.monthlySearches : null;
  let confidence: KeywordChoice["confidence"] = "low";
  if (score !== null && words(winner!.keyword).length >= 2) {
    if (score >= 10000) confidence = "high";
    else if (score >= 1000) confidence = "medium";
  }

  // Winner first, then known volumes, then no-data, excluded last.
  const rank = (v: ScoredKeyword) => (v === winner ? 0 : v.excluded ? 3 : v.noData ? 2 : 1);
  variations.sort((a, b) => rank(a) - rank(b) || b.monthlySearches - a.monthlySearches);

  return {
    recommended: winner?.keyword ?? "",
    recommendedScore: score,
    confidence,
    variations,
    reason,
  };
}
