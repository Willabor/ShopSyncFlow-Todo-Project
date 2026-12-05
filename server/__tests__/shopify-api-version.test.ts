import { describe, it, expect, vi } from 'vitest';
import { resolveShopifyApiVersion } from '../shopify-api-version';

describe('Shopify API version is pinned in one place (#4)', () => {
  it('defaults to 2026-01 (the version Shopify serves today for our retired 2024-01 requests)', () => {
    expect(resolveShopifyApiVersion(undefined)).toBe('2026-01');
    expect(resolveShopifyApiVersion('  ')).toBe('2026-01');
  });
  it('SHOPIFY_API_VERSION overrides it', () => {
    expect(resolveShopifyApiVersion('2026-10')).toBe('2026-10');
  });
  it('an invalid value falls back to the default with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveShopifyApiVersion('2026-02')).toBe('2026-01');
    expect(resolveShopifyApiVersion('latest')).toBe('2026-01');
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
