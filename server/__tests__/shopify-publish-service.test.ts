/**
 * Service-level tests for the Shopify publish path. fetch, storage and the db
 * are mocked: nothing here talks to Shopify or the database.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ourCategoryForSave, statusFieldsForSave } from '../../client/src/lib/category-fields';
import { parseStatusChange, localStatusAfterUpdate } from '../services/shopify-publish-mapping';

const storageMock = vi.hoisted(() => ({
  getProductVariants: vi.fn(),
  getProductOptions: vi.fn(),
  updateProduct: vi.fn(),
  updateProductVariant: vi.fn(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));

// Chainable stub for drizzle queries (select().from().where()… resolves to [])
vi.mock('../db', () => {
  const chain: any = new Proxy(function () {}, {
    get: (_t, key) => (key === 'then' ? (resolve: (v: unknown[]) => void) => resolve([]) : chain),
    apply: () => chain,
  });
  return { db: chain };
});

process.env.SHOPIFY_STORE_URL = 'test-store.myshopify.com';
process.env.SHOPIFY_ACCESS_TOKEN = 'test-token-not-real';

type Call = { url: string; method: string; body: any };
let calls: Call[];
// The product's SEO as Shopify has it now (read before the SEO write; decision B)
let liveSeo: { title: string | null; description: string | null } | null = { title: null, description: null };
let liveSeoFails = false;
// The product's tags as Shopify has them now (read before the PUT); null = read fails
let liveTags: string[] | null = [];
// How Shopify answers the category productUpdate: ok | userError | down
let categoryMode: 'ok' | 'userError' | 'down' = 'ok';

function installFetch(createdHandle: string) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
    if (url.includes('/graphql.json') && body.query.includes('ProductSeo')) {
      if (liveSeoFails) return { ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' };
      return json({ data: { product: liveSeo === null ? null : { seo: liveSeo } } });
    }
    if (url.includes('/graphql.json') && body.query.includes('ProductTags')) {
      if (liveTags === null) return { ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' };
      return json({ data: { product: { tags: liveTags } } });
    }
    if (url.includes('/graphql.json') && body.variables?.input?.category) {
      if (categoryMode === 'down') return { ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' };
      if (categoryMode === 'userError') return json({ data: { productUpdate: { product: null, userErrors: [{ field: ['category'], message: 'Category is invalid' }] } } });
      return json({ data: { productUpdate: { product: { id: body.variables.input.id, category: { id: body.variables.input.category } }, userErrors: [] } } });
    }
    if (url.includes('/graphql.json')) {
      return json({ data: { productUpdate: { product: { id: body.variables.input.id, seo: body.variables.input.seo ?? null, category: null }, userErrors: [] } } });
    }
    if (method === 'GET' && url.includes('/products.json')) return json({ products: [] });
    if ((method === 'POST' || method === 'PUT') && /\/products(\/\d+)?\.json/.test(url)) {
      return json({ product: {
        id: 111, title: body.product.title, handle: createdHandle, admin_graphql_api_id: 'gid://shopify/Product/111',
        status: body.product.status ?? 'active', // Shopify keeps its own when none is sent
        variants: [{ id: 1, product_id: 111, title: 'Small', sku: '112620', price: '75.00', option1: 'Black', option2: 'Small', option3: null }],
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
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); liveSeo = { title: null, description: null }; liveSeoFails = false; liveTags = []; categoryMode = 'ok'; });

  // Decision B: Shopify wins, per field
  const seoWrites = () => calls.filter((c) => c.url.includes('/graphql.json') && c.body.variables?.input?.seo).map((c) => c.body.variables.input.seo);
  const seoProduct = { ...baseProduct, shopifyProductId: 'gid://shopify/Product/111' };

  it('B: both SEO fields empty on Shopify -> both written', async () => {
    installFetch('x'); liveSeo = { title: null, description: '' };
    const result = await service.updateProduct(seoProduct);
    expect(seoWrites()).toEqual([{ title: 'Smoke Rise Men Unbroken Tee - Black', description: 'Shop the Smoke Rise tee.' }]);
    expect(result.warnings ?? []).toEqual([]);
  });

  it('B: SEO title set on Shopify -> kept; empty description -> written', async () => {
    installFetch('x'); liveSeo = { title: 'Hand-edited title', description: null };
    await service.updateProduct(seoProduct);
    expect(seoWrites()).toEqual([{ description: 'Shop the Smoke Rise tee.' }]);
  });

  it('B: SEO description set on Shopify -> kept; empty title -> written', async () => {
    installFetch('x'); liveSeo = { title: '  ', description: 'Live description' };
    await service.updateProduct(seoProduct);
    expect(seoWrites()).toEqual([{ title: 'Smoke Rise Men Unbroken Tee - Black' }]);
  });

  it('B: both set on Shopify -> no SEO write at all', async () => {
    installFetch('x'); liveSeo = { title: 'Live title', description: 'Live description' };
    const result = await service.updateProduct(seoProduct);
    expect(seoWrites()).toEqual([]);
    expect(result.warnings ?? []).toEqual([]);
  });

  it('gate: a value that breaks a rule is not written; one [SeoGate] line is logged', async () => {
    installFetch('x'); liveSeo = { title: null, description: null };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await service.updateProduct({ ...seoProduct, metaTitle: 'Smoke Rise Men Unbroken Tee - Premium Fit | Shop Now' });
    expect(seoWrites()).toEqual([{ description: 'Shop the Smoke Rise tee.' }]);
    expect(warn).toHaveBeenCalledWith("[SeoGate] skip product=p1 field=title rule=promo:'Premium',cta:'Shop Now'");
  });

  it('gate: when every field fails, no SEO mutation is sent at all', async () => {
    installFetch('x'); liveSeo = { title: null, description: null };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await service.updateProduct({ ...seoProduct, metaTitle: 'Smoke Rise Men Unbroken Tee - Bl', metaDescription: 'Shop now!' });
    expect(seoWrites()).toEqual([]);
  });

  it('B: if the live SEO cannot be read, nothing is written and a warning is returned', async () => {
    installFetch('x'); liveSeoFails = true;
    const result = await service.updateProduct(seoProduct);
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
    const gql = calls.filter((c) => c.url.includes('/graphql.json')).map((c) => c.body.variables.input);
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

  // Speedy, 2026-12-09: the PUT replaces Shopify's whole tag list; our DB copy can be stale
  describe('tags on update: live Shopify tags are read right before the PUT', () => {
    const putTags = () => calls.find((c) => c.method === 'PUT' && /\/products\/111\.json/.test(c.url))!.body.product.tags;
    const tagged = { ...seoProduct, tags: 'Boys, Jeans', generatedKeywords: ['boys-stacked-jeans'] };

    it('a tag added in Shopify after our last sync is kept; ours are added once', async () => {
      installFetch('x'); liveTags = ['Boys', 'Jeans', 'Holiday-Drop'];
      await service.updateProduct(tagged);
      expect(putTags()).toBe('Boys, Jeans, Holiday-Drop, boys-stacked-jeans');
    });

    it('case-insensitive: "jeans" on Shopify and "Jeans" here is one tag', async () => {
      installFetch('x'); liveTags = ['jeans'];
      await service.updateProduct(tagged);
      expect(putTags()).toBe('jeans, Boys, boys-stacked-jeans');
    });

    it('live tags cannot be read -> no tags field in the PUT (Shopify keeps its list) + a warning', async () => {
      installFetch('x'); liveTags = null;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = await service.updateProduct(tagged);
      const put = calls.find((c) => c.method === 'PUT' && /\/products\/111\.json/.test(c.url))!;
      expect(put.body.product).not.toHaveProperty('tags');
      expect(result.warnings.join(' ')).toMatch(/Tags not updated on Shopify/);
    });

    it('the tags are read BEFORE the PUT', async () => {
      installFetch('x'); liveTags = ['A'];
      await service.updateProduct(tagged);
      const readAt = calls.findIndex((c) => c.url.includes('/graphql.json') && c.body.query.includes('ProductTags'));
      const putAt = calls.findIndex((c) => c.method === 'PUT');
      expect(readAt).toBeGreaterThanOrEqual(0);
      expect(readAt).toBeLessThan(putAt);
    });

    it('create (publishProduct) does not read live tags: there is no Shopify product yet', async () => {
      installFetch('smoke-rise-men-unbroken-tee-black');
      await service.publishProduct({ ...baseProduct, tags: 'Boys' }, false);
      expect(calls.some((c) => c.url.includes('/graphql.json') && c.body.query?.includes('ProductTags'))).toBe(false);
    });
  });

  // ChatDev F5: a failed category sync is a warning, not a silent log line
  describe('F5: category sync result reaches the user', () => {
    const withCategory = { ...seoProduct, tenantId: 't1', shopifyCategoryId: 'gid://shopify/TaxonomyCategory/aa-1-25-1-4' };
    const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

    it('saved and confirmed: no warning', async () => {
      installFetch('x');
      const r = await service.updateProduct(withCategory);
      expect(r.warnings.filter((w: string) => /category/i.test(w))).toEqual([]);
    });
    it('Shopify userError: warning on update', async () => {
      installFetch('x'); categoryMode = 'userError'; quiet();
      const r = await service.updateProduct(withCategory);
      expect(r.warnings.join(' ')).toMatch(/Shopify category not saved: Category is invalid/);
    });
    it('request fails: warning on create', async () => {
      installFetch('x'); categoryMode = 'down'; quiet();
      const r = await service.publishProduct({ ...baseProduct, tenantId: 't1', shopifyCategoryId: 'aa-1-25-1-4' }, false);
      expect(r.warnings.join(' ')).toMatch(/Shopify category not saved/);
    });
  });

  // ChatDev F1 / Speedy's ruling (2026-12-09): an UPDATE sends no status - Shopify keeps
  // its own. Only an explicit "Set Active" / "Set Draft" (statusChange) sends one.
  describe('F1: an update never changes Shopify status on its own', () => {
    const put = () => calls.find((c) => c.method === 'PUT' && /\/products\/111\.json/.test(c.url))!.body.product;

    it('(a) archived on Shopify, our DB says archived: no status sent', async () => {
      installFetch('x');
      await service.updateProduct({ ...seoProduct, status: 'archived', publishStatus: 'published' });
      expect(put()).not.toHaveProperty('status');
    });

    it('(b) row damaged by live code (local_draft / not_published, but linked): no status sent', async () => {
      installFetch('x');
      await service.updateProduct({ ...seoProduct, status: 'local_draft', publishStatus: 'not_published' });
      expect(put()).not.toHaveProperty('status');
    });

    it('(c) activated in the Shopify admin, our DB still says draft: no status sent', async () => {
      installFetch('x');
      await service.updateProduct({ ...seoProduct, status: 'draft', publishStatus: 'published' });
      expect(put()).not.toHaveProperty('status');
    });

    it('(d) the route default (no statusChange in the body) means no status', async () => {
      expect(parseStatusChange(undefined)).toBeUndefined();
      expect(parseStatusChange(false)).toBeUndefined();          // old clients sent publishAsActive=false
      expect(parseStatusChange('archived')).toBeUndefined();     // only the two explicit choices
      installFetch('x');
      await service.updateProduct({ ...seoProduct, status: 'active' }, parseStatusChange(undefined));
      expect(put()).not.toHaveProperty('status');
    });

    it('explicit "Set Active" / "Set Draft" sends exactly that status', async () => {
      installFetch('x');
      await service.updateProduct(seoProduct, parseStatusChange('active'));
      expect(put().status).toBe('active');
      installFetch('x');
      await service.updateProduct(seoProduct, parseStatusChange('draft'));
      expect(put().status).toBe('draft');
    });

    it("our local status follows Shopify's answer after an update", async () => {
      expect(localStatusAfterUpdate('ACTIVE')).toBe('active');
      expect(localStatusAfterUpdate('archived')).toBe('archived');
      expect(localStatusAfterUpdate(undefined)).toBeUndefined();
      installFetch('x');
      const result = await service.updateProduct(seoProduct);
      expect(result.shopifyStatus).toBe('active'); // the mock answers like Shopify does
    });

    it('a Content Studio save still keeps status / publishStatus (1882eb7)', () => {
      expect(statusFieldsForSave(true)).toEqual({});
      expect('category' in ourCategoryForSave(true, 'T-Shirts')).toBe(false);
    });
  });

  it('#7: update never sends a handle (live URLs are not renamed)', async () => {
    installFetch('whatever-shopify-has');
    await service.updateProduct({ ...baseProduct, shopifyProductId: 'gid://shopify/Product/111', handle: 'a-different-local-handle' });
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
});
