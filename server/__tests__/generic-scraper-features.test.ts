import { describe, it, expect, vi } from "vitest";
vi.mock("../utils/polite-fetch.js", () => ({ PoliteFetcher: class { fetch() { throw new Error("no network in tests"); } } }));
import { parseProductPage } from "../services/generic-brand-scraper.service";

const page = (description: string) => `<!doctype html><html><head><title>x</title></head><body>
  <header><nav><ul><li><a href="/shop">Shop All</a></li><li><a href="/contact">Contact Us</a></li></ul></nav></header>
  <ol class="breadcrumbs"><li>Home</li><li>Men</li></ol>
  <main>
    <ul class="site-menu"><li>New Arrivals</li></ul>
    <h1>Classic Tee</h1>
    ${description}
    <ul class="related"><li><a href="/p/2">Other Tee</a></li></ul>
  </main>
  <footer><ul><li>Returns</li><li>Privacy</li></ul></footer>
</body></html>`;

const criteria = { productName: "Classic Tee" } as any;

describe("#16 generic scraper", () => {
  it("takes features only from the description's lists", () => {
    const html = page(`<div class="product-description"><p>A heavyweight tee for everyday wear and more.</p>
      <ul><li>Ribbed crew neck</li><li>Double-needle hem</li></ul></div>`);
    expect(parseProductPage(html, "https://brand.test/p/1", criteria).features).toEqual(["Ribbed crew neck", "Double-needle hem"]);
  });

  it("returns no features (not the menus) when the description has no list", () => {
    const html = page(`<div class="product-description"><p>A heavyweight tee for everyday wear, cut for a relaxed fit.</p></div>`);
    const { features } = parseProductPage(html, "https://brand.test/p/1", criteria);
    expect(features).toEqual([]);
  });

  it("keeps decimals in material and care", () => {
    const html = page(`<div class="product-description"><p>Fabric: 5.3 oz ring-spun cotton. Care: Wash at 30 degrees. Tumble dry low.</p></div>`);
    const parsed = parseProductPage(html, "https://brand.test/p/1", criteria);
    expect(parsed.material).toBe("5.3 oz ring-spun cotton");
    expect(parsed.care).toBe("Wash at 30 degrees");
  });
});
