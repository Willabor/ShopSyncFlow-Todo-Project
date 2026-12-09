/** ChatDev F3 / Speedy: an auto run never overwrites a saved or edited value; never ''. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { nextMetaDescription } from "@/lib/meta-description";

const mine = "Thrds boys ripped stacked jeans in black, flare fit. Hand-edited.";

describe("nextMetaDescription", () => {
  it("auto run after a title change keeps the hand-saved value", () => {
    const r = nextMetaDescription({ current: mine, generated: "Something new", auto: true, editedByHand: true });
    expect(r.value).toBe(mine);
    expect(r.replaced).toBe(false);
    expect(r.warning).toMatch(/kept/);
  });
  it("no candidate passed (server sent ''): the old value stays, with a warning - never ''", () => {
    for (const auto of [true, false]) {
      const r = nextMetaDescription({ current: mine, generated: "", auto, editedByHand: false });
      expect(r.value).toBe(mine);
      expect(r.warning).toBeTruthy();
    }
  });
  it("a click on Generate replaces it with a passing candidate", () => {
    expect(nextMetaDescription({ current: mine, generated: "New one", auto: false, editedByHand: true }).value).toBe("New one");
  });
  it("auto run replaces a value that was only generated, not hand-edited", () => {
    expect(nextMetaDescription({ current: "old generated", generated: "New one", auto: true, editedByHand: false }).value).toBe("New one");
  });
});

describe("Content Studio wiring (source check)", () => {
  const src = readFileSync("client/src/pages/content-studio.tsx", "utf8").replace(/\r\n/g, "\n");
  it("the title-change auto run is marked auto, and onSuccess goes through nextMetaDescription", () => {
    expect(src).toContain("generateMetaMutation.mutate({ auto: true });");
    expect(src).toContain("const next = nextMetaDescription({");
    expect(src).not.toContain("setMetaDescription(data.metaDescription);");
  });
  it("a hand Save marks the value as edited", () => {
    expect(src).toContain("setMetaDescEditedByHand(true);");
  });
});
