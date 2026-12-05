import { describe, it, expect } from 'vitest';
import { contentUpdateFrom } from '@/lib/duplicate-update';

describe('contentUpdateFrom (#9: "Update Existing" in the duplicate dialog)', () => {
  const newProductPayload = {
    title: 'Smoke Rise Men Unbroken Tee - Black',
    vendor: 'Smoke Rise',
    description: '<p>New copy</p>',
    sku: '112620',
    price: '30.00', // wholesale
    category: 'Shirts',
    styleNumber: 'KT26F548',
    images: ['https://cdn.example.com/a.jpg'],
    metadata: { color: 'Black' },
    status: 'local_draft',
    publishStatus: 'not_published',
    metaTitle: 'Smoke Rise Unbroken Tee',
    metaDescription: '',
    focusKeyword: null,
    googleCategory: { id: 'aa-1', name: 'T-Shirts', path: 'Apparel > Shirts > T-Shirts' },
    shopifyCategoryId: 'gid://shopify/TaxonomyCategory/aa-1',
    generatedKeywords: [],
  };

  it('sends only generated content, never status, publish status, price, SKU, images or metadata', () => {
    const out = contentUpdateFrom(newProductPayload);
    for (const k of ['status', 'publishStatus', 'price', 'sku', 'vendor', 'images', 'metadata', 'styleNumber', 'category']) {
      expect(out).not.toHaveProperty(k);
    }
    expect(out).toEqual({
      title: 'Smoke Rise Men Unbroken Tee - Black',
      description: '<p>New copy</p>',
      metaTitle: 'Smoke Rise Unbroken Tee',
      googleCategory: { id: 'aa-1', name: 'T-Shirts', path: 'Apparel > Shirts > T-Shirts' },
      shopifyCategoryId: 'gid://shopify/TaxonomyCategory/aa-1',
    });
  });

  it('blank generated fields are not sent, so they never clear existing values', () => {
    const out = contentUpdateFrom({ metaDescription: '  ', focusKeyword: null, generatedKeywords: [] });
    expect(out).toEqual({});
  });
});
