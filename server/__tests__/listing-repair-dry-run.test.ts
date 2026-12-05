import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { planSeoRepair, planWeightRepair, assertQueryOnly } from '../scripts/listing-repair-dry-run.mjs';

describe('listing repair dry run — planning only', () => {
  it('SEO: plans a write when Shopify has no SEO title (the #1 symptom)', () => {
    const plan = planSeoRepair(
      { metaTitle: 'Smoke Rise Men Unbroken SS Tee - Black', metaDescription: 'The Smoke Rise tee.' },
      { seo: { title: null, description: null }, seoMetafields: [{ key: 'title_tag' }, { key: 'description_tag' }] });
    expect(plan).toEqual({
      wouldWrite: { seo: { title: 'Smoke Rise Men Unbroken SS Tee - Black', description: 'The Smoke Rise tee.' } },
      skipped: [],
      current: { title: null, description: null },
      leftoverSeoMetafields: ['title_tag', 'description_tag'],
    });
  });

  it('SEO (gate): a value that fails the rules is reported as skipped, not planned', () => {
    const plan = planSeoRepair(
      { metaTitle: 'Smoke Rise Men Unbroken Ss Tee - Premium Fit - Black', metaDescription: 'The Smoke Rise tee.' },
      { seo: { title: null, description: null } },
      { productId: 'p1', title: 'Smoke Rise Men Unbroken SS Tee Black', vendor: 'Smoke Rise' });
    expect(plan?.wouldWrite).toEqual({ seo: { description: 'The Smoke Rise tee.' } });
    expect(plan?.skipped).toEqual([{ field: 'title', rules: "promo:'Premium'" }]);
  });

  it('SEO: nothing to do when Shopify already matches', () => {
    expect(planSeoRepair({ metaTitle: 'A', metaDescription: 'B' }, { seo: { title: 'A', description: 'B' } })).toBeNull();
  });

  it('SEO: never plans to clear a value (blank local fields are skipped)', () => {
    expect(planSeoRepair({ metaTitle: '', metaDescription: null }, { seo: { title: 'Live', description: 'Live' } })).toBeNull();
  });

  it('SEO (decision B): a live value is never replaced; only empty fields are filled', () => {
    expect(planSeoRepair({ metaTitle: 'New', metaDescription: '' }, { seo: { title: 'Old', description: 'Keep' } })).toBeNull();
    expect(planSeoRepair({ metaTitle: 'New', metaDescription: 'New desc' }, { seo: { title: 'Hand-edited', description: null } }))
      .toMatchObject({ wouldWrite: { seo: { description: 'New desc' } } });
    expect(planSeoRepair({ metaTitle: 'New', metaDescription: 'New desc' }, { seo: { title: ' ', description: 'Live' } }))
      .toMatchObject({ wouldWrite: { seo: { title: 'New' } } });
  });

  it('weight: a 4 oz variant shown as 4 lb on Shopify is planned for repair', () => {
    expect(planWeightRepair({ weight: '4', weightUnit: 'oz' }, { unit: 'POUNDS', value: 4 }))
      .toEqual({ wouldWrite: { weight: { value: 4, unit: 'OUNCES' } }, current: { value: 4, unit: 'POUNDS' } });
  });

  it('weight: nothing to do when Shopify already matches; unknown units skipped', () => {
    expect(planWeightRepair({ weight: '4', weightUnit: 'oz' }, { unit: 'OUNCES', value: 4 })).toBeNull();
    expect(planWeightRepair({ weight: '4', weightUnit: 'stone' }, { unit: 'POUNDS', value: 4 })).toBeNull();
  });

  it('refuses any GraphQL document that is not a query', () => {
    expect(() => assertQueryOnly('query X { shop { name } }')).not.toThrow();
    expect(() => assertQueryOnly('mutation X { productUpdate(input: {}) { userErrors { message } } }')).toThrow(/read-only/);
    expect(() => assertQueryOnly('# comment\nmutation { a }')).toThrow();
    expect(() => assertQueryOnly('{ shop { name } }')).toThrow();
  });
});
