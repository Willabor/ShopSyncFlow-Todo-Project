import { describe, it, expect } from 'vitest';
import { checkSalesPoint, salesPointLength, SALES_POINT_MAX_CHARS } from '../../shared/sales-point-rules';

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
