/**
 * Predefined size order for consistent sorting across all products
 *
 * Covers all size formats used in retail:
 * - Toddler sizes (2T-10T)
 * - Range sizes (1-2T, 3-4T, etc.)
 * - Numeric sizes with decimals (1.5, 2, 2.5, etc.)
 * - Hat sizes with fractions (6 3/8, 6 1/2, etc.)
 * - Waist x Length combinations (26W x 30L, etc.; small x, Willabor 2026-12-07)
 * - Simple inch measurements (24", 26", etc.)
 * - Standard sizing (OneSize, X-Small, Small, Medium, Large, etc.)
 */
export const SIZE_ORDER = [
  '2T', '3T', '4T', '5T', '6T', '7T', '8T', '9T', '10T',
  '1-2T', '3-4T', '5-6T', '7-8T', '10-12T',
  '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5', '5.5', '6', '6.5',
  '6 3/8', '6 1/2', '6 5/8', '6 3/4', '6 7/8',
  '7', '7 1/8', '7 1/4', '7 3/8', '7.5', '7 1/2', '7 5/8', '7 3/4', '7 7/8',
  '8', '8 1/8', '8 1/4', '8 3/8', '8 1/2', '8 5/8', '8 3/4', '8.5',
  '9', '9.5', '10', '10.5', '11', '11.5', '12', '12.5', '13', '13.5', '14', '15', '16', '17', '18', '19',
  '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44',
  '24"', '26"',
  '26W x 30L', '28"',
  '28W x 28L', '28W x 29L', '28W x 30L', '28W x 31L', '28W x 32L', '28W x 36L',
  '29W x 28L', '29W x 29L', '29W x 30L', '29W x 31L', '29W x 32L', '29W x 36L',
  '30"', '30W x 28L', '30W x 29L', '30W x 30L', '30W x 31L', '30W x 32L', '30W x 33L', '30W x 34L', '30W x 36L',
  '31W x 30L', '31W x 32L',
  '32"', '32W x 28L', '32W x 29L', '32W x 30L', '32W x 31L', '32W x 32L', '32W x 33L', '32W x 34L', '32W x 36L', '32W x 38L',
  '33W x 30L', '33W x 32L',
  '34"', '34W x 28L', '34W x 29L', '34W x 30L', '34W x 31L', '34W x 32L', '34W x 33L', '34W x 34L', '34W x 36L', '34W x 38L',
  '35W x 30L', '35W x 32L',
  '36W x 28L', '36W x 29L', '36W x 30L', '36W x 31L', '36W x 32L', '36W x 33L', '36W x 34L', '36W x 36L', '36W x 38L',
  '37W x 30L', '37W x 32L',
  '38W x 28L', '38W x 30L', '38W x 31L', '38W x 32L', '38W x 33L', '38W x 34L', '38W x 36L', '38W x 38L',
  '40W x 28L', '40W x 30L', '40W x 31L', '40W x 32L', '40W x 33L', '40W x 34L', '40W x 36L', '40W x 38L',
  '42W x 28L', '42W x 29L', '42W x 30L', '42W x 31L', '42W x 32L', '42W x 33L', '42W x 34L', '42W x 36L',
  '44W x 28L', '44W x 29L', '44W x 30L', '44W x 32L', '44W x 34L', '44W x 36L',
  '46W x 28L', '46W x 30L', '46W x 32L', '46W x 34L',
  '48W x 28L', '48W x 30L', '48W x 32L', '48W x 34L',
  '50W x 28L', '50W x 32L', '50W x 34L',
  '52W x 32L',
  '54W x 32L',
  '56W x 32L', '56W x 34L',
  '58W x 32L', '58W x 34L',
  '60W x 32L', '60W x 34L',
  'OneSize', 'X-Small', 'Small', 'Medium', 'Large', 'X-Large', 'XX-Large', 'XXX-Large', 'XXXX-Large', 'XXXXX-Large', 'XXXXXX-Large'
];

/** "34W X 32L", "34w x 32l", "34WX32L" -> "34W x 32L". */
const WAIST_LENGTH = /^\s*(\d{1,3}(?:\.\d+)?)\s*W\s*X\s*(\d{1,3}(?:\.\d+)?)\s*L\s*$/i;

/**
 * Jean sizes use a SMALL x: "34W x 32L", never "34W X 32L" (Willabor,
 * 2026-12-07, #32121). QuickBooks still holds capital X, so every value the
 * app saves or sends to Shopify goes through this. Only a waist x length
 * size is changed; "XL", "X-Large" or any other value comes back as it was.
 */
export function normalizeSize<T extends string | null | undefined>(value: T): T {
  if (typeof value !== "string") return value;
  const m = value.match(WAIST_LENGTH);
  return (m ? `${m[1]}W x ${m[2]}L` : value) as T;
}

const SIZE_INDEX = new Map(SIZE_ORDER.map((s, i) => [s.toLowerCase(), i] as const));

/** Position in SIZE_ORDER, ignoring case and capital/small x; -1 if not listed. */
export function sizeOrderIndex(size: string | null | undefined): number {
  if (!size) return -1;
  return SIZE_INDEX.get(normalizeSize(size).trim().toLowerCase()) ?? -1;
}

/** Compare two sizes by SIZE_ORDER (case-insensitive), unknown sizes last, A-Z. */
export function compareSizes(a: string | null | undefined, b: string | null | undefined): number {
  const indexA = sizeOrderIndex(a);
  const indexB = sizeOrderIndex(b);
  if (indexA !== -1 && indexB !== -1) return indexA - indexB;
  if (indexA !== -1) return -1;
  if (indexB !== -1) return 1;
  return (a || "").localeCompare(b || "", undefined, { sensitivity: "base" });
}

/**
 * Sort sizes using predefined order
 *
 * Uses SIZE_ORDER array to maintain consistent sorting across all products.
 * Case-insensitive: "34W X 32L" and "34W x 32L" sort the same.
 * Sizes not in the predefined list are placed at the end in alphabetical order.
 *
 * @param sizes - Array of size strings
 * @returns Sorted array following the predefined order
 */
export function sortSizesByOrder(sizes: string[]): string[] {
  return [...sizes].sort(compareSizes);
}

/** The spellings of a size that mean the same variant: "34W x 32L" -> also "34W X 32L" (stale rows). */
export function sizeSpellings(value: string): string[] {
  const small = normalizeSize(value);
  if (small === value && !WAIST_LENGTH.test(value)) return [value];
  return Array.from(new Set([value, small, small.replace(" x ", " X ")]));
}

/** Option values with each waist x length size in small x, duplicates removed. */
export function normalizeOptionValues<T extends string[] | null | undefined>(values: T): T {
  if (!Array.isArray(values)) return values;
  return Array.from(new Set(values.map((v) => normalizeSize(v)))) as T;
}

/** A variant (or partial update) with option1-3 and the "Color / Size" title in small x. */
export function normalizeVariantSizes<T extends { option1?: string | null; option2?: string | null; option3?: string | null; title?: string | null }>(v: T): T {
  const out = { ...v };
  for (const k of ["option1", "option2", "option3"] as const) if (k in out) out[k] = normalizeSize(out[k]) as T[typeof k];
  if (typeof out.title === "string") out.title = out.title.split(" / ").map((p) => normalizeSize(p)).join(" / ") as T["title"];
  return out;
}
