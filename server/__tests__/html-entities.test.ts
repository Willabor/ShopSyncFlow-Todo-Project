/** ChatDev should-fix: decode HTML entities before every text check. */
import { describe, it, expect } from "vitest";
import { decodeEntities, htmlToCheckText } from "../../shared/html-text";
import { checkDescription } from "../../shared/description-rules";
import { containsExactPhrase, checkProductTitle } from "../../shared/title-rules";
import { checkMetaDescription } from "../services/meta-tags-generator";

describe("decodeEntities", () => {
  it("numeric, hex and named", () => {
    expect(decodeEntities("men&#39;s &#x27;x&#x27; &rsquo; &amp; &nbsp;")).toBe("men's 'x' ’ &  ");
    expect(htmlToCheckText("<p>men&rsquo;s&nbsp;jeans</p>")).toBe("men’s jeans");
  });
});

describe("keyword checks read entities as text", () => {
  const kw = "men's jeans";
  it("description: 'men&#39;s jeans' contains the keyword", () => {
    const codes = checkDescription("<p>Our men&#39;s jeans are black.</p>", { focusKeyword: kw, dataText: "", hasBrandData: false });
    expect(codes.filter((c) => c.startsWith("keyword"))).toEqual([]);
  });
  it("description: &rsquo; works too", () => {
    const codes = checkDescription("<p>Our men&rsquo;s jeans are black.</p>", { focusKeyword: kw, dataText: "", hasBrandData: false });
    expect(codes.filter((c) => c.startsWith("keyword"))).toEqual([]);
  });
  it("title / meta: containsExactPhrase decodes", () => {
    expect(containsExactPhrase("Brand Men&#39;s Jeans - Black", kw)).toBe(true);
    expect(checkProductTitle("Brand Men&#39;s Jeans - Black", { focusKeyword: kw, brand: "Brand", color: "Black", division: "men" }))
      .not.toContain(`keyword:'${kw}' missing`);
  });
  it("meta description: the keyword check decodes", () => {
    const req = { productName: "Jeans", brand: "Brand", targetKeyword: kw } as any;
    const d = "Our men&#39;s jeans in black with a relaxed fit for every day, made to last season after season in the city.";
    expect(checkMetaDescription(d, req)).not.toContain(`keyword:'${kw}' missing`);
    // control: without the keyword it IS reported, so the check really runs
    expect(checkMetaDescription("Black jeans with a relaxed fit for every day, made to last season after season in the city.", req)).toContain(`keyword:'${kw}' missing`);
  });
});
