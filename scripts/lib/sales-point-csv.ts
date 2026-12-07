/** CSV helpers shared by the sales-point checker and the rewrite batch (#22). */

/** RFC 4180 CSV: quoted fields, "" escapes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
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

export const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** Header -> column index finder (case and spaces ignored); -1 if missing. */
export function columns(header: string[]) {
  return (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
}

export function parseAllowedCaps(raw: string | undefined): { words: string[]; invalid: string[] } {
  const tokens = (raw ?? "").split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
  // Only capitals tokens (letters, digits, - . & ') may be exempted; this column
  // cannot switch off any other rule.
  const ok = (t: string) => /^[A-Z0-9][A-Z0-9'’.&-]*$/.test(t) && /[A-Z]/.test(t);
  return { words: tokens.filter(ok), invalid: tokens.filter((t) => !ok(t)) };
}
