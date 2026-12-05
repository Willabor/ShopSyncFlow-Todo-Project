import { describe, it, expect } from 'vitest';
import { contentUpdateFrom, replacementUpdateFrom } from '@/lib/duplicate-update';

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

describe('replacementUpdateFrom (Content Studio manual mode replaces an existing product)', () => {
  const productId = '7d1c2a6e-1111-2222-3333-444455556666';
  const current = {
    id: productId,
    status: 'active',
    publishStatus: 'published',
    price: '89.99',
    sku: 'JC-100-BLK',
    styleNumber: null,
    images: ['https://cdn/a.jpg', 'https://cdn/b.jpg'],
    metadata: { imageAlts: { 'https://cdn/a.jpg': 'Front view', 'https://cdn/b.jpg': 'Back view' }, qbItemId: '42' },
  };
  // What buildProductData() produces in manual mode
  const next = {
    title: 'New Title',
    description: '<p>New</p>',
    metaTitle: 'Meta',
    metaDescription: '',
    focusKeyword: 'kw',
    category: 'Jeans',
    vendor: 'Jordan Craig',
    styleNumber: productId,
    sku: null,
    price: '0',
    status: 'local_draft',
    publishStatus: 'not_published',
    images: ['https://cdn/b.jpg', 'https://brand/c.jpg'],
    metadata: { styleNumber: productId, color: 'N/A', sizes: [], skus: [], msrp: 0, wholesalePrice: 0 },
  };

  it('never sends status, publish status, price, SKU or a replaced metadata', () => {
    const out = replacementUpdateFrom({ next, current, productId, keepOriginalImages: true });
    for (const key of ['status', 'publishStatus', 'price', 'sku', 'metadata', 'images', 'metaDescription']) {
      expect(out).not.toHaveProperty(key);
    }
    expect(out).toMatchObject({ title: 'New Title', description: '<p>New</p>', metaTitle: 'Meta', focusKeyword: 'kw', category: 'Jeans', vendor: 'Jordan Craig', aiGenerated: true });
  });

  it('does not write the placeholder style number (product id or MANUAL-<time>)', () => {
    expect(replacementUpdateFrom({ next, current, productId, keepOriginalImages: true })).not.toHaveProperty('styleNumber');
    expect(replacementUpdateFrom({ next: { ...next, styleNumber: 'MANUAL-1733400000000' }, current, productId, keepOriginalImages: true })).not.toHaveProperty('styleNumber');
    expect(replacementUpdateFrom({ next: { ...next, styleNumber: 'JC-100' }, current, productId, keepOriginalImages: true }).styleNumber).toBe('JC-100');
  });

  it('with new images, keeps other metadata and the alt text of images still on the product', () => {
    const out = replacementUpdateFrom({ next, current, productId, keepOriginalImages: false });
    expect(out.images).toEqual(['https://cdn/b.jpg', 'https://brand/c.jpg']);
    expect(out.metadata).toEqual({ qbItemId: '42', imageAlts: { 'https://cdn/b.jpg': 'Back view' } });
  });

  it('ignores an "Unknown" vendor', () => {
    expect(replacementUpdateFrom({ next: { ...next, vendor: 'Unknown' }, current, productId, keepOriginalImages: true })).not.toHaveProperty('vendor');
  });
});
