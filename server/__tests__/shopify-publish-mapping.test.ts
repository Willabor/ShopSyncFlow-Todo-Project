import { describe, it, expect } from 'vitest';
import { buildSeoInput, toShopifyWeightUnit, buildVariantWeight } from '../services/shopify-publish-mapping';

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
