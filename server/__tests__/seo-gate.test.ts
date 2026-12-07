import { describe, it, expect, vi } from "vitest";
import { checkSeoField, cutFragment, gateSeoWrite, SEO_TITLE_MAX } from "@shared/seo-gate";

const ctx = (title: string, vendor = "", description = "") => ({ productId: "p1", title, vendor, description });

describe("SEO gate: cut detection (real values from the DB)", () => {
  it("flags values cut in the middle of a word", () => {
    expect(cutFragment("Rebel Minds Boys Racer Ripstop Windbreaker Jacket - Sleek Bl", 60,
      ctx("Rebel Minds Boys Racer Ripstop Windbreaker Jacket - Black", "Rebel Minds"))).toBe("Bl");
    expect(cutFragment("Smoke Rise Men Elevate Ss Tee - Modern Classic Fit - Blac", 60,
      ctx("Smoke Rise Men Elevate SS Tee Black", "Smoke Rise"))).toBe("Blac");
    expect(cutFragment("Roberto Vino Milano Unisex Milano Games Zip up Sweater Hoodi", 60,
      ctx("Roberto Vino Milano Unisex Milano Games Zip Up Sweater Hoodie", "Roberto Vino Milano"))).toBe("Hoodi");
  });

  it("flags a dangling separator", () => {
    expect(cutFragment("Roku Studio Men Fly High Boxy Tee - Premium Relaxed Fit -", 60, ctx("Roku Studio Men Fly High Boxy Tee"))).toBe("-");
    expect(cutFragment("these durable Black Shadow denim shorts,", 160, ctx("Shorts"))).toBe(",");
  });

  it("flags a 1-2 letter fragment at exactly the maximum", () => {
    const v = "Roku Studio Men Earned in Chaos Boxy Tee - Modern Loose Fi F";
    expect(v.length).toBe(60);
    expect(cutFragment(v, 60, ctx("Roku Studio Men Earned In Chaos Boxy Tee", "Roku Studio"))).toBe("F");
  });

  it("does NOT flag a whole word at exactly the maximum (no false skips)", () => {
    const v = "Roku Studio Men Fallen Angel Enzyme Washed Drop Shoulder Tee";
    expect(v.length).toBe(60);
    expect(cutFragment(v, 60, ctx("Roku Studio Men Fallen Angel Enzyme Washed Drop Shoulder Tee"))).toBeNull();
    // a whole word that is not in the product's own text
    const w = "Corrupt K-9 One Shot Baggy Flare Sweat Pants Lava Red - Bold";
    expect(w.length).toBe(60);
    expect(cutFragment(w, 60, ctx("Corrupt K-9 One Shot Baggy Flare Sweatpants Lava Red"))).toBeNull();
  });

  it("does NOT flag sizes, numbers, a final full stop or trailing spaces", () => {
    expect(cutFragment("New Era 5950 Fitted Cap - Size 7 1/8", 60, ctx("New Era 5950 Fitted Cap"))).toBeNull();
    expect(cutFragment("Jordan Craig Men Stacked Jeans - Big and Tall XL", 60, ctx("Jordan Craig Stacked Jeans"))).toBeNull();
    expect(cutFragment("Discover the Smoke Rise Zip Hoodie in Black. ", 160, ctx("Smoke Rise Zip Hoodie"))).toBeNull();
    expect(cutFragment("KB Ethos Floral Bucket Hat - Black & Blue Design", 60,
      ctx("KB Ethos Floral Bucket Hat", "KB Ethos", "<p>Designed with a floral print.</p>"))).toBeNull();
  });
});

describe("SEO gate: content rules", () => {
  const c = ctx("Jordan Craig Men Beautiful Game Track Pants Black", "Jordan Craig");
  it("promo, caps, call to action, commerce, length", () => {
    expect(checkSeoField("title", "Jordan Craig Beautiful Game Track Pants - Premium Fit", c)).toEqual(["promo:'Premium'"]);
    expect(checkSeoField("title", "Jordan Craig Beautiful Game Track Pants | Shop Now", c)).toEqual(["cta:'Shop Now'"]);
    expect(checkSeoField("title", "Smoke Rise SANCTUARY Tee - Black", ctx("Smoke Rise Sanctuary Tee", "Smoke Rise"))).toEqual(["caps:'SANCTUARY'"]);
    expect(checkSeoField("description", "Track pants with free shipping on every order.", c)).toEqual(["commerce:'shipping'"]);
    const long = "Jordan Craig Men Beautiful Game Track Pants in Black for Everyday";
    expect(checkSeoField("title", long, c)).toEqual([`length:${long.length}>${SEO_TITLE_MAX}`]);
  });

  it("allows the brand in capitals, abbreviations, fabric % and care in SEO text", () => {
    expect(checkSeoField("title", "EPTM Men Kora Polo Tee - Cream Green", ctx("EPTM Kora Polo Tee", "EPTM"))).toEqual([]);
    expect(checkSeoField("description", "A 100% cotton tee. Machine wash cold.", c)).toEqual([]);
  });
});

describe("gateSeoWrite", () => {
  it("writes passing fields, skips failing ones with one greppable line each", () => {
    const log = vi.fn();
    const out = gateSeoWrite(
      { title: "Jordan Craig Beautiful Game Track Pants - Premium Fit", description: "Black track pants with a relaxed fit." },
      ctx("Jordan Craig Men Beautiful Game Track Pants Black", "Jordan Craig"),
      log,
    );
    expect(out).toEqual({ description: "Black track pants with a relaxed fit." });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[SeoGate] skip product=p1 field=title rule=promo:'Premium'");
  });

  it("returns null when nothing passes, and for no input", () => {
    const log = vi.fn();
    expect(gateSeoWrite({ title: "Shop Now!" }, ctx("Tee"), log)).toBeNull();
    expect(log.mock.calls[0][0]).toBe("[SeoGate] skip product=p1 field=title rule=cta:'Shop Now'");
    expect(gateSeoWrite(null, ctx("Tee"), log)).toBeNull();
  });
});
