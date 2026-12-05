/**
 * Service-level tests for the Shopify publish path. fetch, storage and the db
 * are mocked: nothing here talks to Shopify or the database.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const storageMock = vi.hoisted(() => ({
  getProductVariants: vi.fn(),
  getProductOptions: vi.fn(),
  updateProduct: vi.fn(),
  updateProductVariant: vi.fn(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));

// Chainable stub for drizzle queries (select().from().where()… resolves to dbRows.rows, [] by default)
const dbRows = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('../db', () => {
  const chain: any = new Proxy(function () {}, {
    get: (_t, key) => (key === 'then' ? (resolve: (v: unknown[]) => void) => resolve(dbRows.rows) : chain),
    apply: () => chain,
  });
  return { db: chain };
});

process.env.SHOPIFY_STORE_URL = 'test-store.myshopify.com';
process.env.SHOPIFY_ACCESS_TOKEN = 'test-token-not-real';

type Call = { url: string; method: string; body: any };
let calls: Call[];
// What Shopify's SKU search returns, by searched SKU ('ERROR' = the search fails)
let skuSearch: Record<string, Array<{ sku: string; product: { id: string } }> | 'ERROR' | 'MANY'> = {};
// The product's SEO as Shopify has it now (read before the SEO write; decision B)
let liveSeo: { title: string | null; description: string | null } | null = { title: null, description: null };
let liveSeoFails = false;

// liveOwner: the product's custom.listing_owner on Shopify (null = not set); 'ERROR' = the read fails;
// 'DELETED' = the product no longer exists on Shopify
function installFetch(createdHandle: string, liveOwner: string | null = 'shopsyncflow') {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
    if (url.includes('/graphql.json') && String(body.query).includes('DuplicateSku')) {
      const sku = /sku:"(.*)"/.exec(body.variables.q)?.[1] ?? '';
      const hits = skuSearch[sku] ?? [];
      if (hits === 'ERROR') return { ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' };
      if (hits === 'MANY') {
        const near = Array.from({ length: 50 }, (_, i) => ({ sku: `${sku}-${i}`, product: { id: `gid://shopify/Product/${500 + i}` } }));
        return json({ data: { productVariants: { nodes: near, pageInfo: { hasNextPage: true } } } });
      }
      return json({ data: { productVariants: { nodes: hits, pageInfo: { hasNextPage: false } } } });
    }
    if (url.includes('/graphql.json') && String(body.query).includes('ListingOwner')) {
      if (liveOwner === 'ERROR') return json({ errors: [{ message: 'Throttled' }] });
      if (liveOwner === 'DELETED') return json({ data: { product: null } });
      return json({ data: { product: { metafield: liveOwner === null ? null : { value: liveOwner } } } });
    }
    if (url.includes('/graphql.json') && body.query.includes('ProductSeo')) {
      if (liveSeoFails) return { ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' };
      return json({ data: { product: liveSeo === null ? null : { seo: liveSeo } } });
    }
    if (url.includes('/graphql.json')) {
      return json({ data: { productUpdate: { product: { id: body.variables.product.id, seo: body.variables.product.seo ?? null, category: null }, userErrors: [] } } });
    }
    if (method === 'GET' && url.includes('/products.json')) return json({ products: [] });
    if (method === 'PUT' && /\/variants\/\d+\.json/.test(url)) {
      return json({ variant: { id: 1, sku: body.variant.sku, inventory_item_id: 501 } });
    }
    if (liveOwner === 'DELETED' && method === 'PUT' && /\/products\/\d+\.json/.test(url)) {
      return { ok: false, status: 404, json: async () => ({ errors: 'Not Found' }), text: async () => '{"errors":"Not Found"}' };
    }
    if ((method === 'POST' || method === 'PUT') && /\/products(\/\d+)?\.json/.test(url)) {
      return json({ product: {
        id: 111, title: body.product.title, handle: createdHandle, admin_graphql_api_id: 'gid://shopify/Product/111',
        variants: [{ id: 1, product_id: 111, title: 'Small', sku: '112620', price: '75.00', option1: 'Black', option2: 'Small', option3: null, inventory_item_id: 501 }],
        images: [],
      } });
    }
    return json({});
  }));
}

const baseProduct = {
  id: 'p1', tenantId: null, title: 'Smoke Rise Men Unbroken Tee - Black', vendor: 'Smoke Rise',
  handle: 'smoke-rise-men-unbroken-tee-black', description: '<p>x</p>', productType: 'Men-Tops-T-Shirts',
  tags: '', generatedKeywords: [], images: [], metaTitle: 'Smoke Rise Men Unbroken Tee - Black',
  metaDescription: 'Shop the Smoke Rise tee.', focusKeyword: null, styleNumber: 'KT26F548', bulletPoints: [],
  googleCategory: null, shopifyCategoryId: null, shopifyProductId: null, metadata: null,
} as any;

const variants = [{ id: 'v1', sku: '112620', price: '75.00', option1: 'Black', option2: 'Small', option3: null, weight: '4', weightUnit: 'oz', compareAtPrice: null, barcode: null }];
const options = [{ id: 'o1', name: 'Color', position: 1, values: ['Black'] }, { id: 'o2', name: 'Size', position: 2, values: ['Small'] }];

describe('ShopifyPublishService', () => {
  let service: any;
  beforeEach(async () => {
    vi.resetModules();
    storageMock.getProductVariants.mockResolvedValue(variants);
    storageMock.getProductOptions.mockResolvedValue(options);
    storageMock.updateProduct.mockResolvedValue({});
    storageMock.updateProductVariant.mockResolvedValue({});
    ({ shopifyPublishService: service } = await import('../services/shopify-publish.service'));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); dbRows.rows = []; skuSearch = {}; liveSeo = { title: null, description: null }; liveSeoFails = false; });

  // Decision B: Shopify wins, per field
  const seoWrites = () => calls.filter((c) => c.url.includes('/graphql.json') && c.body.variables?.product?.seo).map((c) => c.body.variables.product.seo);
  const seoProduct = { ...baseProduct, shopifyProductId: 'gid://shopify/Product/111' };

  it('B: both SEO fields empty on Shopify -> both written', async () => {
    installFetch('x'); liveSeo = { title: null, description: '' };
    const result = await service.updateProduct(seoProduct, true);
    expect(seoWrites()).toEqual([{ title: 'Smoke Rise Men Unbroken Tee - Black', description: 'Shop the Smoke Rise tee.' }]);
    expect(result.warnings ?? []).toEqual([]);
  });

  it('B: SEO title set on Shopify -> kept; empty description -> written', async () => {
    installFetch('x'); liveSeo = { title: 'Hand-edited title', description: null };
    await service.updateProduct(seoProduct, true);
    expect(seoWrites()).toEqual([{ description: 'Shop the Smoke Rise tee.' }]);
  });

  it('B: SEO description set on Shopify -> kept; empty title -> written', async () => {
    installFetch('x'); liveSeo = { title: '  ', description: 'Live description' };
    await service.updateProduct(seoProduct, true);
    expect(seoWrites()).toEqual([{ title: 'Smoke Rise Men Unbroken Tee - Black' }]);
  });

  it('B: both set on Shopify -> no SEO write at all', async () => {
    installFetch('x'); liveSeo = { title: 'Live title', description: 'Live description' };
    const result = await service.updateProduct(seoProduct, true);
    expect(seoWrites()).toEqual([]);
    expect(result.warnings ?? []).toEqual([]);
  });

  it('B: if the live SEO cannot be read, nothing is written and a warning is returned', async () => {
    installFetch('x'); liveSeoFails = true;
    const result = await service.updateProduct(seoProduct, true);
    expect(seoWrites()).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/could not read the current SEO/);
  });

  it('#1: create sends SEO through the GraphQL seo input, not seo.* metafields', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    const result = await service.publishProduct(baseProduct, false);
    const create = calls.find((c) => c.method === 'POST' && c.url.includes('/products.json'))!;
    const nsKeys = (create.body.product.metafields || []).map((m: any) => `${m.namespace}.${m.key}`);
    expect(nsKeys).not.toContain('seo.title_tag');
    expect(nsKeys).not.toContain('seo.description_tag');
    const gql = calls.filter((c) => c.url.includes('/graphql.json') && c.body.variables.product).map((c) => c.body.variables.product);
    expect(gql).toContainEqual({ id: 'gid://shopify/Product/111', seo: { title: 'Smoke Rise Men Unbroken Tee - Black', description: 'Shop the Smoke Rise tee.' } });
    expect(result.warnings).toEqual([]);
  });

  it('#3: a 4 oz variant goes up as 4 oz', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    await service.publishProduct(baseProduct, false);
    const create = calls.find((c) => c.method === 'POST' && c.url.includes('/products.json'))!;
    expect(create.body.product.variants[0]).toMatchObject({ weight: 4, weight_unit: 'oz' });
  });

  it('#7: create sends the local handle', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    await service.publishProduct(baseProduct, false);
    const create = calls.find((c) => c.method === 'POST' && c.url.includes('/products.json'))!;
    expect(create.body.product.handle).toBe('smoke-rise-men-unbroken-tee-black');
  });

  it('#7: if Shopify adjusts the handle, the local handle is updated to match', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black-1');
    await service.publishProduct({ ...baseProduct, tenantId: 't1' }, false);
    expect(storageMock.updateProduct).toHaveBeenCalledWith('t1', 'p1', { handle: 'smoke-rise-men-unbroken-tee-black-1' });
  });

  it('#7: update never sends a handle (live URLs are not renamed)', async () => {
    installFetch('whatever-shopify-has');
    await service.updateProduct({ ...baseProduct, shopifyProductId: 'gid://shopify/Product/111', handle: 'a-different-local-handle' }, true);
    const put = calls.find((c) => c.method === 'PUT' && /\/products\/111\.json/.test(c.url))!;
    expect(put.body.product).not.toHaveProperty('handle');
    expect(storageMock.updateProduct).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ handle: expect.anything() }));
  });

  it('#1: a rejected SEO update is returned as a warning, not swallowed', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    const realFetch = (globalThis as any).fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.includes('/graphql.json') && String(init.body).includes('"seo"')) {
        return { ok: true, status: 200, json: async () => ({ data: { productUpdate: { product: null, userErrors: [{ field: ['seo'], message: 'Title is too long' }] } } }) };
      }
      return realFetch(url, init);
    }));
    const result = await service.publishProduct(baseProduct, false);
    expect(result.warnings).toEqual(['SEO title/description not saved on Shopify: Title is too long']);
  });

  it('#7b: each image is sent with its own alt text; title only as fallback', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    await service.publishProduct({
      ...baseProduct,
      images: ['https://cdn.example.com/front.jpg', 'https://cdn.example.com/back.jpg'],
      metadata: { styleNumber: 'KT26F548', imageAlts: { 'https://cdn.example.com/front.jpg': 'Black crew-neck tee, front view with chest logo' } },
    }, false);
    const create = calls.find((c) => c.method === 'POST' && c.url.includes('/products.json'))!;
    expect(create.body.product.images).toEqual([
      { src: 'https://cdn.example.com/front.jpg', alt: 'Black crew-neck tee, front view with chest logo' },
      { src: 'https://cdn.example.com/back.jpg', alt: 'Smoke Rise Men Unbroken Tee - Black' },
    ]);
  });

  it('#5: update does not overwrite stock of variants that already exist on Shopify', async () => {
    installFetch('whatever');
    storageMock.getProductVariants.mockResolvedValue([{ ...variants[0], shopifyVariantId: 'gid://shopify/ProductVariant/1' }]);
    const inv = vi.spyOn(service, 'setupPerLocationInventory').mockResolvedValue(undefined);
    await service.updateProduct({ ...baseProduct, tenantId: 't1', shopifyProductId: 'gid://shopify/Product/111' }, true);
    expect(inv).not.toHaveBeenCalled();
  });

  it('#5: update sets stock only for a variant that is new on Shopify', async () => {
    installFetch('whatever');
    storageMock.getProductVariants.mockResolvedValue([{ ...variants[0], shopifyVariantId: null }]);
    const inv = vi.spyOn(service, 'setupPerLocationInventory').mockResolvedValue(undefined);
    await service.updateProduct({ ...baseProduct, tenantId: 't1', shopifyProductId: 'gid://shopify/Product/111' }, true);
    expect(inv).toHaveBeenCalledTimes(1);
    expect(inv.mock.calls[0][1]).toEqual([expect.objectContaining({ id: 1 })]);
  });

  it('#5: syncing one existing variant never touches its stock', async () => {
    installFetch('whatever');
    storageMock.getProductVariants.mockResolvedValue([{ ...variants[0], shopifyVariantId: 'gid://shopify/ProductVariant/1' }]);
    // The product has a tenant and QB has stock for this SKU, so the old code pushed it
    dbRows.rows = [{ ...baseProduct, tenantId: 't1', shopifyProductId: 'gid://shopify/Product/111' }];
    vi.spyOn(service, 'getPerLocationInventory').mockResolvedValue({ '112620': { 'gid://shopify/Location/9': 7 } });
    vi.spyOn(service, 'getTenantShopifyLocations').mockResolvedValue(['gid://shopify/Location/9']);
    const setQty = vi.spyOn(service, 'setPerLocationInventory').mockResolvedValue(undefined);
    const activate = vi.spyOn(service, 'activateInventoryAtLocations').mockResolvedValue(undefined);
    const result = await service.syncVariantToShopify('p1', 'v1');
    expect(result.success).toBe(true);
    expect(setQty).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.includes('/graphql.json') && !String(c.body.query).includes('ListingOwner'))).toBe(false);
  });

  const live = { ...baseProduct, tenantId: 't1', shopifyProductId: 'gid://shopify/Product/111' };
  const ownerKeys = (c: Call | undefined) => (c?.body.product.metafields || []).filter((m: any) => m.key === 'listing_owner').map((m: any) => m.value);
  const productPut = () => calls.find((c) => c.method === 'PUT' && /\/products\/111\.json/.test(c.url));

  it('#6: create stamps listing_owner=shopsyncflow', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    await service.publishProduct(baseProduct, false);
    expect(ownerKeys(calls.find((c) => c.method === 'POST' && c.url.includes('/products.json')))).toEqual(['shopsyncflow']);
  });

  it('#6: update of a product owned by someone else is refused and writes nothing', async () => {
    installFetch('x', 'monalisa');
    await expect(service.updateProduct(live, true)).rejects.toThrow(/listing owner is "monalisa"/);
    expect(calls.filter((c) => c.method !== 'GET' && !String(c.body?.query ?? '').includes('ListingOwner'))).toEqual([]);
  });

  it('#6: update of an unmarked (back-catalog) product goes ahead but does not claim it', async () => {
    installFetch('x', null);
    await service.updateProduct(live, true);
    expect(productPut()).toBeDefined();
    expect(ownerKeys(productPut())).toEqual([]);
  });

  it('#6: update of our own product keeps the marker', async () => {
    installFetch('x', 'shopsyncflow');
    await service.updateProduct(live, true);
    expect(ownerKeys(productPut())).toEqual(['shopsyncflow']);
  });

  it('#6: if the owner cannot be read, nothing is written (fail-closed)', async () => {
    installFetch('x', 'ERROR');
    await expect(service.updateProduct(live, true)).rejects.toThrow(/could not read the listing owner/);
    expect(productPut()).toBeUndefined();
  });

  it('#6: variant sync on a product owned by someone else is refused', async () => {
    installFetch('x', 'monalisa');
    storageMock.getProductVariants.mockResolvedValue([{ ...variants[0], shopifyVariantId: 'gid://shopify/ProductVariant/1' }]);
    dbRows.rows = [live];
    const result = await service.syncVariantToShopify('p1', 'v1');
    expect(result).toMatchObject({ success: false, message: expect.stringMatching(/listing owner is "monalisa"/) });
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('#6: a product deleted on Shopify still fails with 404, so the route can re-create it', async () => {
    installFetch('x', 'DELETED');
    await expect(service.updateProduct(live, true)).rejects.toThrow(/404|Not Found/);
    expect(productPut()).toBeDefined();
  });

  const created = () => calls.find((c) => c.method === 'POST' && c.url.includes('/products.json'));
  const twoVariants = [variants[0], { ...variants[0], id: 'v2', sku: '112621', option2: 'Medium' }];

  it('#12: finds a duplicate anywhere in the store (SKU search, not the first 250 products)', async () => {
    installFetch('x');
    skuSearch = { '112620': [{ sku: '112620', product: { id: 'gid://shopify/Product/999' } }] };
    await expect(service.publishProduct(baseProduct, false)).rejects.toThrow('Product with SKU "112620" already exists in Shopify (ID: 999)');
    expect(created()).toBeUndefined();
  });

  it('#12: checks every SKU, not only the first variant', async () => {
    installFetch('x');
    storageMock.getProductVariants.mockResolvedValue(twoVariants);
    skuSearch = { '112621': [{ sku: '112621', product: { id: 'gid://shopify/Product/998' } }] };
    await expect(service.publishProduct(baseProduct, false)).rejects.toThrow(/"112621" already exists/);
    expect(created()).toBeUndefined();
  });

  it('#12: a near match from the search is not a duplicate', async () => {
    installFetch('x');
    skuSearch = { '112620': [{ sku: '112620-1', product: { id: 'gid://shopify/Product/997' } }] };
    await service.publishProduct(baseProduct, false);
    expect(created()).toBeDefined();
  });

  it('#12: if the check fails, nothing is published (fail-closed)', async () => {
    installFetch('x');
    skuSearch = { '112620': 'ERROR' };
    await expect(service.publishProduct(baseProduct, false)).rejects.toThrow(/could not check Shopify for duplicate SKU "112620"/);
    expect(created()).toBeUndefined();
  });

  it('#12: a full page of near matches with more pages and none exact is "could not check"', async () => {
    installFetch('x');
    skuSearch = { '112620': 'MANY' };
    await expect(service.publishProduct(baseProduct, false)).rejects.toThrow(/could not check Shopify for duplicate SKU "112620" \(more than 50 near matches/);
    expect(created()).toBeUndefined();
  });

  it('#4: every Shopify call uses the pinned API version; productUpdate uses the product: argument', async () => {
    installFetch('smoke-rise-men-unbroken-tee-black');
    await service.publishProduct({ ...baseProduct, tenantId: 't1', shopifyCategoryId: 'aa-1-13' }, false);
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c.url).toContain('/admin/api/2026-01/');
    const updates = calls.filter((c) => String(c.body?.query ?? '').includes('productUpdate'));
    expect(updates.length).toBe(2); // category + SEO
    for (const u of updates) {
      expect(u.body.query).toContain('productUpdate(product: $product)');
      expect(u.body.variables).not.toHaveProperty('input');
    }
  });
});
