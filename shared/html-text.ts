/**
 * Decode HTML entities before any text check (ChatDev should-fix, Speedy's ruling):
 * "men&#39;s jeans" read as "men 39 s jeans" and the keyword was reported missing.
 * Named entities we see in product copy, plus every numeric one (&#39; &#x27;).
 * Unknown named entities become a space.
 */
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  ndash: "–", mdash: "—", hellip: "…",
  reg: "®", trade: "™", copy: "©", deg: "°", times: "×",
  frac12: "½", frac14: "¼", frac34: "¾", prime: "′", Prime: "″",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }
    return NAMED[body] ?? NAMED[body.toLowerCase()] ?? " ";
  });
}

/** HTML to plain text for checks: tags out, entities decoded, whitespace collapsed. */
export function htmlToCheckText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}
