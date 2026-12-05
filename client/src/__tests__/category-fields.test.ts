import { describe, it, expect } from 'vitest';
import { shopifyCategoryFieldsFrom } from '@/lib/category-fields';

describe('shopifyCategoryFieldsFrom (#7c: Content Studio category reaches Shopify)', () => {
  it('uses the full GID when the picker provides it', () => {
    expect(shopifyCategoryFieldsFrom({ id: 'aa-1-13-8', gid: 'gid://shopify/TaxonomyCategory/aa-1-13-8', path: 'Apparel & Accessories > Clothing > Clothing Tops > T-Shirts' }))
      .toEqual({ shopifyCategoryId: 'gid://shopify/TaxonomyCategory/aa-1-13-8', shopifyCategoryPath: 'Apparel & Accessories > Clothing > Clothing Tops > T-Shirts' });
  });
  it('falls back to the short id (manual pre-fill has gid "")', () => {
    expect(shopifyCategoryFieldsFrom({ id: 'gid://shopify/TaxonomyCategory/aa-1-12-4', gid: '', path: 'Apparel & Accessories > Clothing > Pants > Jeans' }))
      .toEqual({ shopifyCategoryId: 'gid://shopify/TaxonomyCategory/aa-1-12-4', shopifyCategoryPath: 'Apparel & Accessories > Clothing > Pants > Jeans' });
    expect(shopifyCategoryFieldsFrom({ id: 'aa-2-17-1' })).toEqual({ shopifyCategoryId: 'aa-2-17-1' });
  });
  it('returns nothing when no category is picked, so a saved category is never cleared', () => {
    expect(shopifyCategoryFieldsFrom(null)).toEqual({});
    expect(shopifyCategoryFieldsFrom({ id: '', gid: '' })).toEqual({});
  });
});
