/**
 * Judge a CSV of sales points with the app's own checker (#22), so a rewrite
 * file and the app can never disagree about what passes.
 *
 * Usage:  npx tsx scripts/check-sales-points.ts input.csv > result.csv
 *
 * Input columns (header row required, any order): product_id, key, text
 *   optional: vendor (brand words may be capitals), description (for the
 *   "copies a description sentence" warning), allowed_caps (names that are
 *   written in capitals and are not emphasis, e.g. an artist "DMX" or a model
 *   "RS-X"; separate several with spaces, commas or semicolons. Each must be a
 *   capitals token; anything else is reported as an input error).
 * Output columns: product_id, key, length, pass, failed_rules, warnings,
 *   valid_in_product (how many of this product's rows pass; Google needs ≥ 2),
 *   allowed_caps (as used for that row, so the exception stays visible)
 * A summary goes to stderr. Reads and writes nothing else.
 */
import * as fs from "fs";
import { checkSalesPoint, salesPointLength } from "../shared/sales-point-rules";

/** RFC 4180 CSV: quoted fields, "" escapes, newlines inside quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

const file = process.argv[2];
if (!file) {
  console.error("Usage: npx tsx scripts/check-sales-points.ts input.csv > result.csv");
  process.exit(2);
}
const [header, ...data] = parseCsv(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
const iId = col("product_id"), iKey = col("key"), iText = col("text"), iVendor = col("vendor"), iDesc = col("description");
const iCaps = col("allowed_caps");
if (iId < 0 || iKey < 0 || iText < 0) {
  console.error(`Missing column(s). Need product_id, key, text. Found: ${header.join(", ")}`);
  process.exit(2);
}

function parseAllowedCaps(raw: string | undefined): { words: string[]; invalid: string[] } {
  const tokens = (raw ?? "").split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
  // Only capitals tokens (letters, digits, - . & ') may be exempted; this column
  // cannot switch off any other rule.
  const ok = (t: string) => /^[A-Z0-9][A-Z0-9'’.&-]*$/.test(t) && /[A-Z]/.test(t);
  return { words: tokens.filter(ok), invalid: tokens.filter((t) => !ok(t)) };
}

const results = data.map((r) => {
  const text = r[iText] ?? "";
  const caps = parseAllowedCaps(iCaps >= 0 ? r[iCaps] : undefined);
  const allowedWords = [...(iVendor >= 0 && r[iVendor] ? [r[iVendor]] : []), ...caps.words];
  const check = checkSalesPoint(text, allowedWords, iDesc >= 0 ? r[iDesc] : null);
  if (caps.invalid.length) {
    check.ok = false;
    check.problems.push(`allowed_caps input error: not a capitals word: ${caps.invalid.join(", ")}`);
  }
  return { id: r[iId], key: r[iKey], length: salesPointLength(text.trim()), allowedCaps: caps.words.join(" "), ...check };
});
const validPerProduct = new Map<string, number>();
for (const r of results) if (r.ok) validPerProduct.set(r.id, (validPerProduct.get(r.id) ?? 0) + 1);

const out = ["product_id,key,length,pass,failed_rules,warnings,valid_in_product,allowed_caps"];
for (const r of results) {
  out.push([r.id, r.key, r.length, r.ok ? "yes" : "no", r.problems.join("; "), r.warnings.join("; "), validPerProduct.get(r.id) ?? 0, r.allowedCaps].map(csvCell).join(","));
}
process.stdout.write(out.join("\n") + "\n");

const products = new Set(results.map((r) => r.id));
const passed = results.filter((r) => r.ok).length;
const ruleCounts: Record<string, number> = {};
for (const r of results) for (const p of r.problems) {
  const k = p.replace(/[:(].*$/, "").trim();
  ruleCounts[k] = (ruleCounts[k] ?? 0) + 1;
}
const under2 = [...products].filter((id) => (validPerProduct.get(id) ?? 0) < 2).length;
console.error(`rows ${results.length}, pass ${passed}, fail ${results.length - passed}; products ${products.size}, with fewer than 2 passing: ${under2}`);
console.error("fails by rule:", JSON.stringify(ruleCounts));
