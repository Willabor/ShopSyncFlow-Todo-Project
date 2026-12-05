import { describe, it, expect } from 'vitest';
import { buildSeoInput, toShopifyWeightUnit, buildVariantWeight, newShopifyVariants, numericShopifyId, decideListingOwner, skuSearchQuery, findExactSku } from '../services/shopify-publish-mapping';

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

describe('toShopifyWeightUnit (#3: oz/g/kg were published as lb)', () => {
  it('maps the units the database actually stores', () => {
    expect(toShopifyWeightUnit('lb')).toBe('lb');
    expect(toShopifyWeightUnit('oz')).toBe('oz');
    expect(toShopifyWeightUnit('g')).toBe('g');
    expect(toShopifyWeightUnit('kg')).toBe('kg');
  });

  it('still maps the GraphQL enum names and common spellings', () => {
    expect(toShopifyWeightUnit('POUNDS')).toBe('lb');
    expect(toShopifyWeightUnit('OUNCES')).toBe('oz');
    expect(toShopifyWeightUnit('Grams')).toBe('g');
    expect(toShopifyWeightUnit(' KILOGRAMS ')).toBe('kg');
    expect(toShopifyWeightUnit('lbs')).toBe('lb');
  });

  it('returns undefined for unknown or missing units (never defaults to lb)', () => {
    expect(toShopifyWeightUnit('stone')).toBeUndefined();
    expect(toShopifyWeightUnit('')).toBeUndefined();
    expect(toShopifyWeightUnit(null)).toBeUndefined();
  });
});

describe('buildVariantWeight', () => {
  it('a 4 oz variant is sent as 4 oz, not 4 lb', () => {
    expect(buildVariantWeight('4', 'oz')).toEqual({ weight: 4, weight_unit: 'oz' });
  });
  it('typical lb weights', () => {
    expect(buildVariantWeight('2.1', 'lb')).toEqual({ weight: 2.1, weight_unit: 'lb' });
  });
  it('weight without unit keeps the old behaviour (store default unit)', () => {
    expect(buildVariantWeight('1.1', null)).toEqual({ weight: 1.1 });
  });
  it('unknown unit or invalid value sends nothing', () => {
    expect(buildVariantWeight('3', 'stone')).toEqual({});
    expect(buildVariantWeight('abc', 'lb')).toEqual({});
    expect(buildVariantWeight('-1', 'lb')).toEqual({});
    expect(buildVariantWeight(null, 'lb')).toEqual({});
    expect(buildVariantWeight('', 'lb')).toEqual({});
  });
});

describe('newShopifyVariants (#5: stock only for variants new on Shopify)', () => {
  const returned = [{ id: 1, sku: 'A' }, { id: 2, sku: 'B' }, { id: 3, sku: 'C' }];

  it('variants we already knew are not new (REST ids and gids both match)', () => {
    expect(newShopifyVariants(['1', 'gid://shopify/ProductVariant/2'], returned)).toEqual([{ id: 3, sku: 'C' }]);
  });
  it('a first sync where nothing was known: all are new', () => {
    expect(newShopifyVariants([null, undefined, ''], returned)).toEqual(returned);
  });
  it('all known: nothing is new', () => {
    expect(newShopifyVariants([1, 2, 3], returned)).toEqual([]);
  });
});

describe('numericShopifyId', () => {
  it('handles gids, numbers and blanks', () => {
    expect(numericShopifyId('gid://shopify/ProductVariant/42')).toBe('42');
    expect(numericShopifyId(42)).toBe('42');
    expect(numericShopifyId('42')).toBe('42');
    expect(numericShopifyId(null)).toBeNull();
    expect(numericShopifyId('')).toBeNull();
  });
});

describe('decideListingOwner (#6)', () => {
  it('our own product: update and keep the marker', () => {
    expect(decideListingOwner('shopsyncflow')).toEqual({ allowed: true, stampOwner: true });
    expect(decideListingOwner(' ShopSyncFlow ')).toEqual({ allowed: true, stampOwner: true });
  });
  it('unmarked product: update, but do not claim it', () => {
    expect(decideListingOwner(null)).toEqual({ allowed: true, stampOwner: false });
    expect(decideListingOwner('  ')).toEqual({ allowed: true, stampOwner: false });
  });
  it('another owner: refused', () => {
    const d = decideListingOwner('monalisa');
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.reason).toContain('"monalisa"');
  });
});

describe('skuSearchQuery / findExactSku (#12)', () => {
  it('quotes and escapes the SKU', () => {
    expect(skuSearchQuery(' 112620 ')).toBe('sku:"112620"');
    expect(skuSearchQuery('AB "x" 1')).toBe('sku:"AB \\"x\\" 1"');
    expect(skuSearchQuery('A\\B')).toBe('sku:"A\\\\B"');
  });
  it('keeps only an exact match (trimmed, case-insensitive)', () => {
    const nodes = [{ sku: '112620-1' }, { sku: null }, { sku: ' ab12 ' }];
    expect(findExactSku(nodes, '112620')).toBeNull();
    expect(findExactSku(nodes, 'AB12')).toEqual({ sku: ' ab12 ' });
  });
});

import { decideSeoWrite } from '../services/shopify-publish-mapping';
describe('decideSeoWrite (decision B: Shopify wins, per field)', () => {
  const local = { title: 'App title', description: 'App description' };
  it('empty -> written, set -> kept, both, neither', () => {
    expect(decideSeoWrite(local, { title: null, description: null })).toEqual(local);
    expect(decideSeoWrite(local, { title: 'Live', description: '' })).toEqual({ description: 'App description' });
    expect(decideSeoWrite(local, { title: '', description: 'Live' })).toEqual({ title: 'App title' });
    expect(decideSeoWrite(local, { title: 'Live', description: 'Live' })).toBeNull();
    expect(decideSeoWrite(null, { title: null, description: null })).toBeNull();
    expect(decideSeoWrite({ title: 'App title' }, { title: null, description: null })).toEqual({ title: 'App title' });
  });
});
