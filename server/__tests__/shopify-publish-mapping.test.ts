import { describe, it, expect } from 'vitest';
import { buildSeoInput } from '../services/shopify-publish-mapping';

describe('buildSeoInput (#1: SEO via the GraphQL seo input)', () => {
  it('maps metaTitle/metaDescription to seo.title/seo.description', () => {
    expect(buildSeoInput({ metaTitle: 'Smoke Rise Men Unbroken Tee - Black', metaDescription: 'Shop the tee.' }))
      .toEqual({ title: 'Smoke Rise Men Unbroken Tee - Black', description: 'Shop the tee.' });
  });

  it('trims and sends only the fields that have a value', () => {
    expect(buildSeoInput({ metaTitle: '  Title  ', metaDescription: '' })).toEqual({ title: 'Title' });
    expect(buildSeoInput({ metaTitle: null, metaDescription: 'Desc' })).toEqual({ description: 'Desc' });
  });

  it('returns null when there is nothing to send, so Shopify values are never cleared', () => {
    expect(buildSeoInput({ metaTitle: '', metaDescription: '   ' })).toBeNull();
    expect(buildSeoInput({})).toBeNull();
  });
});
