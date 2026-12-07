import { describe, it, expect } from 'vitest';
import { checkSalesPoint, fillerProblems, BRAND_CAPS_KEEP, salesPointLength, SALES_POINT_MAX_CHARS } from '../../shared/sales-point-rules';

const ok = (t: string, allowed: string[] = []) => checkSalesPoint(t, allowed);

describe('sales-point rules (#22, approved plan steps 1-3)', () => {
  it('accepts the approved style', () => {
    expect(ok('Comfortable Fit: Relaxed through the hip with stretch fabric that moves with you all day.')).toEqual({ ok: true, problems: [], warnings: [] });
    expect(ok('Easy Styling: Pairs with sneakers or boots for a look that works day to night.').ok).toBe(true);
    expect(ok('Made in USA: Cut and sewn in Los Angeles with a XL-friendly roomy fit.').ok).toBe(true);
  });

  it('rule 1: max 150 characters, counted as characters (not bytes or UTF-16 units)', () => {
    expect(SALES_POINT_MAX_CHARS).toBe(150);
    expect(salesPointLength('Café’s 👕')).toBe(8);
    const exactly150 = 'Soft Feel: ' + 'a'.repeat(138) + '.';
    expect(salesPointLength(exactly150)).toBe(150);
    expect(ok(exactly150).ok).toBe(true);
    expect(ok(exactly150.replace('Soft', 'Softer')).problems[0]).toMatch(/too long \(152 > 150/);
  });

  it('rule 2: needs a 2-3 word Title Case header and ": "', () => {
    expect(ok('Relaxed through the hip with stretch fabric.').problems).toContain('must start with a 2-3 word Title Case header and ": "');
    expect(ok('Fit: Relaxed through the hip.').ok).toBe(false); // one word
    expect(ok('Comfortable Fit - Relaxed through the hip.').ok).toBe(false); // dash, not colon
    expect(ok('Fit for Everyday: Relaxed through the hip.').ok).toBe(true);
  });

  it('rule 3: the brand/model-code keep-list (101 tokens from the rewrite load) is not emphasis', () => {
    expect(BRAND_CAPS_KEEP).toHaveLength(101);
    expect(ok('Wingspan Graphic: Signature SYIP Wingspan graphic').ok).toBe(true);
    expect(ok('Crown Shape: New Era 9FIFTY in wool with a high crown').ok).toBe(true);
    expect(ok('Repair Patch: RIP&REPAIR patch on the chest').ok).toBe(true);
    expect(ok('Team Logo: LACOSTE crocodile on the chest').ok).toBe(true);
    // words that are not on the list still count
    expect(ok('Bold Look: An AMAZING tee').problems).toContain('ALL CAPS words: AMAZING');
    expect(ok('Team Pride: Classic BLACK cap').problems).toContain('ALL CAPS words: BLACK');
  });

  it('rule 3: no ALL CAPS for emphasis; abbreviations and the brand are fine', () => {
    expect(ok('Comfortable Fit: A TRULY relaxed cut.').problems).toContain('ALL CAPS words: TRULY');
    expect(ok('PREMIUM STYLE - Experience the energy.').ok).toBe(false);
    expect(ok('Fan Favorite: Official NFL team colors on a structured crown.').ok).toBe(true);
    expect(ok('Brand Detail: The DALCOW logo is embroidered on the front.', ['DALCOW']).ok).toBe(true);
    expect(ok('Brand Detail: The DALCOW logo is embroidered on the front.').ok).toBe(false);
  });

  it('rule 4: no promotional words and no price, shipping, returns or guarantee claims', () => {
    expect(ok('Great Fit: The best jeans you will own.').problems).toContain('promotional word: "best"');
    expect(ok('Quality Build: Premium cotton twill.').ok).toBe(false);
    expect(ok('Easy Returns: Free returns within 30 days.').ok).toBe(false);
    expect(ok('Great Value: Only $20 for a full-zip hoodie.').ok).toBe(false);
    expect(ok('Peace Of Mind: Satisfaction guaranteed.').ok).toBe(false);
  });

  it('rule 5: no fabric percentage and no care instructions', () => {
    expect(ok('Soft Blend: 60% cotton and 40% polyester.').problems).toContain('fabric percentage');
    expect(ok('Easy Care: Machine wash cold and tumble dry low.').ok).toBe(false);
  });

  it('filler: brand-only header and "Authentic [brand]" body (not one of the 5 rules)', () => {
    expect(fillerProblems('3Forty Inc: Authentic 3Forty Inc streetwear', '3Forty Inc')).toEqual([
      'header is only the brand name',
      'filler: says nothing beyond the brand name (e.g. "Authentic [brand] streetwear")',
    ]);
    expect(fillerProblems('Jordan Craig: Part of the Jordan Craig streetwear lineup', 'Jordan Craig')).toHaveLength(2);
    expect(fillerProblems('Brand Story: Authentic Koya Streetwear collection', 'Koya Streetwear')).toHaveLength(1);
    // real product facts are not filler, even with the brand in them
    expect(fillerProblems('Stacked Fit: Jordan Craig jeans with a stacked leg', 'Jordan Craig')).toEqual([]);
    expect(fillerProblems('Jordan Craig Denim: Stacked jeans with a zip fly', 'Jordan Craig')).toEqual([]);
    expect(fillerProblems('Relaxed Fit: Loose through the leg', null)).toEqual([]);
  });

  it('rule 5: a spelled-out percent is a fabric percentage too (rest run row 8930527641832/3)', () => {
    for (const t of [
      '100 Percent Cotton: Durable cotton construction ensures long-lasting wear',
      'Soft Blend: 60 percent cotton and 40 percent polyester',
      'Soft Blend: 60 per cent cotton',
      'Pure Cotton: Made of 100-percent cotton',
      'Pure Cotton: One hundred percent cotton jersey',
    ]) expect(ok(t).problems, t).toContain('fabric percentage');
    // "percent" without a number is not a fabric share
    expect(ok('Bold Look: A tee that is percent of nothing').problems).not.toContain('fabric percentage');
  });

  it('the old generator style fails on several rules at once', () => {
    const old = 'PREMIUM STYLE - Experience the vibrant energy of the Jordan Craig Men Beautiful Game Track Jacket Red, crafted for an exclusive, comfortable fit that elevates your athletic and casual wardrobe effortlessly.';
    const { problems } = ok(old);
    expect(problems.some((p) => p.startsWith('too long'))).toBe(true);
    expect(problems.some((p) => p.startsWith('ALL CAPS'))).toBe(true);
    expect(problems.some((p) => p.startsWith('promotional'))).toBe(true);
  });
});

describe('sales-point rules: size tokens are not emphasis', () => {
  it('XXX-Large and XXXXL are sizes', () => {
    expect(checkSalesPoint('Wide Size Range: Available in small through XXX-Large and XXXXL.').ok).toBe(true);
  });
});

describe('description copy (warning only, not a failure)', () => {
  const description = '<p>Built for everyday wear. The relaxed crew-neck tee has a soft hand feel for all day comfort.</p>';
  it('warns when the benefit copies a description sentence word for word', () => {
    const r = checkSalesPoint('Soft Comfort: The relaxed crew-neck tee has a soft hand feel for all day comfort.', [], description);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual(['copies a description sentence word for word']);
  });
  it('a rewritten benefit is fine', () => {
    const r = checkSalesPoint('Soft Comfort: A soft hand feel keeps this crew-neck easy to wear from morning to night.', [], description);
    expect(r.warnings).toEqual([]);
  });
});

describe('Speedy trial sample 1 findings', () => {
  it('a header word may be a number with a decimal ("Camo 2.0 Print")', () => {
    expect(checkSalesPoint('Camo 2.0 Print: The updated Jordan Craig Camo 2.0 print gives these shorts a bold, modern camouflage look for relaxed streetwear').ok).toBe(true);
  });
  it('ending punctuation is not a rule: with or without a period both pass', () => {
    expect(checkSalesPoint('Relaxed Fit: A modern, relaxed fit keeps this tee comfortable and stylish').ok).toBe(true);
    expect(checkSalesPoint('Relaxed Fit: A modern, relaxed fit keeps this tee comfortable and stylish.').ok).toBe(true);
  });
});

describe('ChatDev review: false rejects fixed, true rejects kept', () => {
  it('headers with a single capital before a hyphen, or letter-digit codes', () => {
    expect(checkSalesPoint('T-Shirt Style: Soft crew neck with a relaxed fit for everyday wear').ok).toBe(true);
    expect(checkSalesPoint('V-Neck Cut: A clean V-neck opening that layers well').ok).toBe(true);
    expect(checkSalesPoint('A-Line Shape: Flares gently from the waist').ok).toBe(true);
    expect(checkSalesPoint('Y2K Look: Low-rise cut inspired by early 2000s style').ok).toBe(true);
  });
  it('"Iron" in a name is not a care instruction; real ironing advice is', () => {
    expect(checkSalesPoint('Graphic Print: Iron Maiden artwork across the chest in faded tones').ok).toBe(true);
    expect(checkSalesPoint('Easy Finish: Cool iron inside out to keep the print sharp').problems.some((p) => p.startsWith('care instruction'))).toBe(true);
  });
  it('"returns to" is not a returns claim; return policies are', () => {
    expect(checkSalesPoint('Classic Look: A design that returns to 90s streetwear roots').ok).toBe(true);
    expect(checkSalesPoint('Easy Returns: Free returns within 30 days').ok).toBe(false);
    expect(checkSalesPoint('Shop Easy: Covered by our return policy').ok).toBe(false);
  });
  it('true rejects stay rejected', () => {
    expect(checkSalesPoint('Best Seller Look: A bold graphic on soft cotton').problems).toContain('promotional word: "Best"');
    expect(checkSalesPoint('Fit: Relaxed through the hip').ok).toBe(false);
  });
  it('a two-word brand from vendor may be in capitals', () => {
    expect(checkSalesPoint('Brand Logo: ROCAWEAR NYC logo embroidered on the chest', ['ROCAWEAR NYC']).ok).toBe(true);
    expect(checkSalesPoint('Brand Logo: ROCAWEAR NYC logo embroidered on the chest').ok).toBe(false);
  });
});
