/** ChatDev: a CRLF "#!" line (Windows checkout) broke loading of the dry-run script. */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

describe("scripts keep LF line endings", () => {
  it(".gitattributes forces eol=lf for the dry-run script and other #! scripts", () => {
    const out = execFileSync("git", ["check-attr", "eol", "--", "server/scripts/listing-repair-dry-run.mjs", "backup.sh"], { encoding: "utf8" });
    expect(out).toContain("server/scripts/listing-repair-dry-run.mjs: eol: lf");
    expect(out).toContain("backup.sh: eol: lf");
  });
  it("the dry-run script's first line has no CR in this checkout", () => {
    const first = readFileSync("server/scripts/listing-repair-dry-run.mjs", "utf8").split("\n")[0];
    expect(first.endsWith("\r")).toBe(false);
  });
});
