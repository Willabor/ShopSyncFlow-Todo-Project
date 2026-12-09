/**
 * Images on update go by id (Speedy next-branch item, 2026-12-09): ids, Files and
 * variant links stay; variant links are matched by URL, never shifted by position.
 * fetch, storage and db are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { imageKey, imagesForUpdate, imageIdsByUrl } from '../services/publish-images';

const storageMock = vi.hoisted(() => ({
  getProductVariants: vi.fn(), getProductOptions: vi.fn(), updateProduct: vi.fn(), updateProductVariant: vi.fn(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../db', () => {
  const chain: any = new Proxy(function () {}, {
    get: (_t, key) => (key === 'then' ? (resolve: (v: unknown[]) => void) => resolve([]) : chain),
    apply: () => chain,
  });
  return { db: chain };
});
process.env.SHOPIFY_STORE_URL = 'test-store.myshopify.com';
process.env.SHOPIFY_ACCESS_TOKEN = 'test-token-not-real';

const CDN = 'https://cdn.shopify.com/s/files/1/0153/1713/9520/files/';
const img1 = `${CDN}Tee-Black-109604.jpg?v=1773483332`;
const img2 = `${CDN}Tee-Black-back.jpg?v=1773483340`;

describe('pure helpers', () => {
  it('imageKey ignores scheme, ?v= and host case', () => {
    expect(imageKey(img1)).toBe(imageKey(`http://CDN.SHOPIFY.COM/s/files/1/0153/1713/9520/files/Tee-Black-109604.jpg?v=9`));
    expect(imageKey(img1)).not.toBe(imageKey(img2));
  });
  it('an image Shopify has goes by id with its alt; a new one keeps src', () => {
    const { images, keptIds } = imagesForUpdate(
      [{ url: img1, input: { src: img1, alt: 'A' } }, { url: 'https://x.test/new.jpg', input: { src: 'https://x.test/new.jpg', alt: 'B' } }],
      [{ id: 47653345820904, src: img1 }],
    );
    expect(images).toEqual([{ id: 47653345820904, alt: 'A' }, { src: 'https://x.test/new.jpg', alt: 'B' }]);
    expect(keptIds.get(img1)).toBe(47653345820904);
  });
  it('a dropped new image does not shift the others: no position guess when counts differ', () => {
    const sent = [{ url: 'https://x.test/a.jpg', input: {} }, { url: 'https://x.test/b.jpg', input: {} }, { url: img1, input: {} }];
    // Shopify failed to fetch a.jpg: it returned only 2 images
    const { ids, unmatched } = imageIdsByUrl(sent, new Map([[img1, 7]]), [{ id: 8, src: `${CDN}b_new.jpg`, position: 1 }, { id: 7, src: img1, position: 2 }]);
    expect(ids.get(img1)).toBe(7);              // kept by id
    expect(ids.has('https://x.test/b.jpg')).toBe(false); // NOT guessed as image 8 or 7
    expect(unmatched).toEqual(['https://x.test/a.jpg', 'https://x.test/b.jpg']);
  });
  it('all new and Shopify returned all of them: matched by position', () => {
    const sent = [{ url: 'https://x.test/a.jpg', input: {} }, { url: 'https://x.test/b.jpg', input: {} }];
    const { ids, unmatched } = imageIdsByUrl(sent, new Map(), [{ id: 2, src: 'z2', position: 2 }, { id: 1, src: 'z1', position: 1 }]);
    expect([ids.get('https://x.test/a.jpg'), ids.get('https://x.test/b.jpg')]).toEqual([1, 2]);
    expect(unmatched).toEqual([]);
  });
});

describe('updateProduct (service)', () => {
  type Call = { url: string; method: string; body: any };
  let calls: Call[];
  let liveImages: Array<{ id: number; src: string; position: number }> | null;
  let service: any;

  function installFetch() {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = (init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      const json = (data: unknown) => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
      if (url.includes('/graphql.json') && body.query.includes('ProductTags')) return json({ data: { product: { tags: [] } } });
      if (url.includes('/graphql.json') && body.query.includes('ProductSeo')) return json({ data: { product: { seo: { title: 'x', description: 'y' } } } });
      if (url.includes('/graphql.json')) return json({ data: { productUpdate: { product: { id: 'gid://shopify/Product/111' }, userErrors: [] } } });
      if (method === 'GET' && url.includes('/products/111.json?fields=images')) {
        if (liveImages === null) return { ok: false, status: 503, json: async () => ({}), text: async () => 'Service Unavailable' };
        return json({ product: { images: liveImages } });
      }
      if (method === 'PUT' && /\/products\/111\.json/.test(url)) {
        // Shopify keeps images sent by id; new src images get new ids at the end
        let next = 900;
        const images = (body.product.images ?? liveImages ?? []).map((i: any, idx: number) => ({
          id: i.id ?? next++, product_id: 111, src: i.src ?? (liveImages ?? []).find((l) => l.id === i.id)?.src ?? `${CDN}new-${idx}.jpg`, position: idx + 1,
        }));
        return json({ product: {
          id: 111, title: body.product.title, handle: 'tee', admin_graphql_api_id: 'gid://shopify/Product/111', status: 'active',
          variants: ['109604', '109605'].map((sku, i) => ({ id: 50 + i, product_id: 111, title: sku, sku, price: '1', option1: 'Black', option2: sku, option3: null })),
          images,
        } });
      }
      return json({});
    }));
  }

  const product = {
    id: '7907cfe5', tenantId: null, title: 'Rebel Minds Men Lovesickness Tapestry Tee - Black', vendor: 'Rebel Minds', handle: 'tee',
    description: '<p>x</p>', productType: 'Men-Tops-T-Shirts', tags: '', generatedKeywords: [], images: [img1, img2],
    metaTitle: null, metaDescription: null, focusKeyword: null, styleNumber: null, bulletPoints: [],
    googleCategory: null, shopifyCategoryId: null, shopifyProductId: 'gid://shopify/Product/111', metadata: null,
  } as any;
  const variants = ['109604', '109605'].map((sku) => ({ id: `v${sku}`, sku, price: '1', option1: 'Black', option2: sku, option3: null, weight: null, weightUnit: null, compareAtPrice: null, barcode: null, imageUrl: img1 }));
  const options = [{ id: 'o1', name: 'Color', position: 1, values: ['Black'] }, { id: 'o2', name: 'Size', position: 2, values: ['109604', '109605'] }];

  beforeEach(async () => {
    vi.resetModules();
    storageMock.getProductVariants.mockResolvedValue(variants);
    storageMock.getProductOptions.mockResolvedValue(options);
    storageMock.updateProduct.mockResolvedValue({});
    storageMock.updateProductVariant.mockResolvedValue({});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    ({ shopifyPublishService: service } = await import('../services/shopify-publish.service'));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const put = () => calls.find((c) => c.method === 'PUT' && /\/products\/111\.json/.test(c.url))!;
  const variantImageIds = () => calls.filter((c) => c.method === 'PUT' && c.url.includes('/variants/')).map((c) => c.body.variant.image_id);

  it('the tee case: images Shopify has are sent by id, so 47653345820904 survives and the variants keep it', async () => {
    liveImages = [{ id: 47653345820904, src: img1, position: 1 }, { id: 47653345820905, src: img2, position: 2 }];
    installFetch();
    await service.updateProduct(product);
    const sent = put().body.product.images;
    expect(sent.map((i: any) => i.id)).toEqual([47653345820904, 47653345820905]);
    expect(sent.some((i: any) => 'src' in i)).toBe(false);
    expect(variantImageIds()).toEqual([47653345820904, 47653345820904]);
  });

  it('live images read BEFORE the PUT', async () => {
    liveImages = [{ id: 1, src: img1, position: 1 }];
    installFetch();
    await service.updateProduct(product);
    const readAt = calls.findIndex((c) => c.url.includes('fields=images'));
    expect(readAt).toBeGreaterThanOrEqual(0);
    expect(readAt).toBeLessThan(calls.indexOf(put()));
  });

  it('live images cannot be read -> no images field (Shopify keeps its own) + a warning', async () => {
    liveImages = null;
    installFetch();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await service.updateProduct(product);
    expect(put().body.product).not.toHaveProperty('images');
    expect(result.warnings.join(' ')).toMatch(/Images not updated on Shopify/);
  });
});
