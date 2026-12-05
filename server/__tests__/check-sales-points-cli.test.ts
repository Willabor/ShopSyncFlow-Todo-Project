import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(__dirname, "../..");
function run(csv: string): string[][] {
  const dir = mkdtempSync(join(tmpdir(), "sp-cli-"));
  const file = join(dir, "in.csv");
  writeFileSync(file, csv);
  // process.execPath + tsx's own CLI (not the .bin shim, which is a .cmd on Windows)
  const tsxCli = join(root, "node_modules/tsx/dist/cli.mjs");
  const out = execFileSync(process.execPath, [tsxCli, join(root, "scripts/check-sales-points.ts"), file], { stdio: ["ignore", "pipe", "pipe"] }).toString();
  return out.trim().split("\n").map((l) => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, "").replace(/""/g, '"')));
}

describe("check-sales-points CLI: allowed_caps column", () => {
  const text = "DMX Tribute Tee: This black tee honors the late DMX with an expressive graphic";

  it("without allowed_caps, an artist name in capitals fails", () => {
    const [, row] = run(`product_id,key,vendor,text\n1,1,Nexus Clothing,"${text}"\n`);
    expect(row[3]).toBe("no");
    expect(row[4]).toContain("ALL CAPS words: DMX");
  });

  it("allowed_caps exempts exactly the listed capitals words, shown in the output", () => {
    const [header, row] = run(`product_id,key,vendor,text,allowed_caps\n1,1,Nexus Clothing,"${text}",DMX\n`);
    expect(header).toContain("allowed_caps");
    expect(row[3]).toBe("yes");
    expect(row[7]).toBe("DMX");
  });

  it("does not exempt anything else (other caps, promo words) and rejects non-capitals entries", () => {
    const [, a] = run(`product_id,key,text,allowed_caps\n1,1,"Tribute Tee: The BEST tribute to DMX",DMX\n`);
    expect(a[3]).toBe("no");
    expect(a[4]).toContain("ALL CAPS words: BEST");
    expect(a[4]).toContain('promotional word: "BEST"');
    const [, b] = run(`product_id,key,text,allowed_caps\n1,1,"Tribute Tee: A tribute to DMX","DMX, premium"\n`);
    expect(b[3]).toBe("no");
    expect(b[4]).toContain("allowed_caps input error: not a capitals word: premium");
  });
});
