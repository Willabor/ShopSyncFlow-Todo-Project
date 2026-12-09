/**
 * Images on update go by id (Speedy next-branch item, 2026-12-09): ids, Files and
 * variant links stay; variant links are matched by URL, never shifted by position.
 * fetch, storage and db are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { imageKey, imagesForUpdate, imageIdsByUrl, planUpdateImages, idsInOurList, readShopifyImageIds, isShopifyCdnUrl, IMAGES_NOT_UPDATED_NO_SYNC } from '../services/publish-images';
import { readFileSync } from 'node:fs';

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

describe('stored-id rule (ChatDev/Speedy #27630-#27641)', () => {
  const ours = [{ url: img1, input: { src: img1, alt: 'a' } }];
  const live = [{ id: 1, src: img1, position: 1 }, { id: 2, src: `${CDN}hand-added.jpg`, position: 2 }];
  it('a live image not in our list and NOT in the stored set (added on Shopify) is kept by id', () => {
    const plan = planUpdateImages(ours, live, [1]);
    expect(plan.send && plan.images).toEqual([{ id: 1, alt: 'a' }, { id: 2 }]);
    expect(plan.send && plan.keptOnShopify).toBe(1);
  });
  it('a live image in the stored set but not in our list (we removed / Replace) is dropped', () => {
    const plan = planUpdateImages(ours, live, [1, 2]);
    expect(plan.send && plan.images).toEqual([{ id: 1, alt: 'a' }]);
    expect(plan.send && plan.droppedByUs).toBe(1);
  });
  it('Content Studio Replace: all old images were ours -> all dropped, new ones by src, nothing appended', () => {
    const plan = planUpdateImages([{ url: 'https://brand.test/new.jpg', input: { src: 'https://brand.test/new.jpg' } }], live, [1, 2]);
    expect(plan.send && plan.images).toEqual([{ src: 'https://brand.test/new.jpg' }]);
  });
  it('no stored set + an image we cannot place -> send nothing (B)', () => {
    expect(planUpdateImages(ours, live, null)).toEqual({ send: false, reason: 'no-sync-record' });
  });
  it('no stored set but every live image is in our list -> nothing to lose, send', () => {
    expect(planUpdateImages(ours, [live[0]], null).send).toBe(true);
  });
  it('R1: an /uploads/ file is matched by the stored map, so it goes by id (no second attachment)', () => {
    const upload = '/uploads/products/tee-front.jpg';
    const { images, keptIds } = imagesForUpdate([{ url: upload, input: { attachment: 'aW1n', alt: 'a' } }],
      [{ id: 900, src: `${CDN}tee-front_abc.jpg` }], { [upload]: 900 });
    expect(images).toEqual([{ id: 900, alt: 'a' }]);
    expect(keptIds.get(upload)).toBe(900);
  });
  it('R1: a stored id that is gone from Shopify is not used (falls back to URL / new upload)', () => {
    const { images } = imagesForUpdate([{ url: '/uploads/x.jpg', input: { attachment: 'eA==' } }], [{ id: 5, src: `${CDN}other.jpg` }], { '/uploads/x.jpg': 900 });
    expect(images).toEqual([{ attachment: 'eA==' }]);
  });
  it('isShopifyCdnUrl: only Shopify-served URLs', () => {
    expect(isShopifyCdnUrl(img1)).toBe(true);
    expect(isShopifyCdnUrl('/uploads/a.jpg')).toBe(false);
    expect(isShopifyCdnUrl('https://brand.example/a.jpg')).toBe(false);
  });

  it('backfill/Sync set = only live ids whose URL is in our list (hand-added stays out)', () => {
    expect(idsInOurList([img1], live)).toEqual([1]);
    expect(readShopifyImageIds({ shopifyImageIds: ['gid://shopify/ProductImage/5', 6] })).toEqual([5, 6]);
    expect(readShopifyImageIds({})).toBeNull();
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
    Object.values(storageMock).forEach((m) => m.mockReset());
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

  const storedIdWrites = () => storageMock.updateProduct.mock.calls.filter((c: any[]) => c[2]?.metadata && 'shopifyImageIds' in c[2].metadata).map((c: any[]) => c[2].metadata.shopifyImageIds);

  it('hand-added picture on Shopify (not in the stored set) is kept + warning; the stored set does NOT gain it', async () => {
    liveImages = [{ id: 11, src: img1, position: 1 }, { id: 12, src: img2, position: 2 }, { id: 99, src: `${CDN}hand.jpg`, position: 3 }];
    installFetch();
    const result = await service.updateProduct({ ...product, tenantId: 't1', metadata: { shopifyImageIds: [11, 12] } });
    expect(put().body.product.images.map((i: any) => i.id)).toEqual([11, 12, 99]);
    expect(result.warnings.join(' ')).toMatch(/1 image\(s\) added on Shopify were kept/);
    expect(storedIdWrites()).toEqual([[11, 12]]);
  });

  it('no stored set + an extra live image -> NO images field, the UI warning, and no set stored', async () => {
    liveImages = [{ id: 11, src: img1, position: 1 }, { id: 99, src: `${CDN}hand.jpg`, position: 2 }];
    installFetch();
    const result = await service.updateProduct({ ...product, tenantId: 't1', images: [img1] });
    expect(put().body.product).not.toHaveProperty('images');
    expect(result.warnings).toContain(IMAGES_NOT_UPDATED_NO_SYNC);
    expect(storedIdWrites()).toEqual([]);
  });

  it('R1: brand images (Content Studio Replace), two updates = the SAME Shopify images, not re-uploaded', async () => {
    const front = 'https://brand.example/tee-front.jpg';
    const brand = 'https://brand.example/tee-back.jpg';
    // update 1: not on Shopify yet -> sent by src; Shopify gives ids 900, 901
    liveImages = [];
    installFetch();
    const p1 = { ...product, tenantId: 't1', images: [front, brand], metadata: { shopifyImageIds: [] } };
    await service.updateProduct(p1);
    expect(put().body.product.images).toEqual([{ src: front, alt: product.title }, { src: brand, alt: product.title }]);
    const stored = storageMock.updateProduct.mock.calls.at(-1)![2].metadata;
    expect(stored.shopifyImageIdByUrl).toEqual({ [front]: 900, [brand]: 901 });
    expect(stored.shopifyImageIds).toEqual([900, 901]);
    // update 2: Shopify now has them under CDN URLs; we send them by id, nothing uploaded again
    liveImages = [{ id: 900, src: `${CDN}tee-front_abc.jpg`, position: 1 }, { id: 901, src: `${CDN}tee-back_def.jpg`, position: 2 }];
    installFetch();
    const result = await service.updateProduct({ ...p1, metadata: stored });
    expect(put().body.product.images).toEqual([{ id: 900, alt: product.title }, { id: 901, alt: product.title }]);
    expect(result.warnings.join(' ')).not.toMatch(/kept|NOT updated/);
  });

  it('R1 end to end: one /uploads file, two updates = ONE Shopify image, same id', async () => {
    const os = await import('node:os');
    const fsp = await import('node:fs/promises');
    const nodePath = await import('node:path');
    const tmp = await fsp.mkdtemp(nodePath.join(os.tmpdir(), 'r1-'));
    await fsp.mkdir(nodePath.join(tmp, 'server', 'uploads', 'products'), { recursive: true });
    await fsp.writeFile(nodePath.join(tmp, 'server', 'uploads', 'products', 'tee.jpg'), 'img');
    const upload = '/uploads/products/tee.jpg';
    const cwd = process.cwd();
    try {
      process.chdir(tmp); // buildImageEntries reads path.join(process.cwd(), 'server', url)
      liveImages = [];
      installFetch();
      const p1 = { ...product, tenantId: 't1', images: [upload], metadata: { shopifyImageIds: [] } };
      await service.updateProduct(p1);
      expect(put().body.product.images).toEqual([{ attachment: Buffer.from('img').toString('base64'), alt: product.title }]);
      const stored = storageMock.updateProduct.mock.calls.at(-1)![2].metadata;
      expect(stored.shopifyImageIdByUrl).toEqual({ [upload]: 900 });
      // Shopify now serves it from its CDN under a different name
      liveImages = [{ id: 900, src: `${CDN}tee_1a2b.jpg`, position: 1 }];
      installFetch();
      await service.updateProduct({ ...p1, metadata: stored });
      expect(put().body.product.images).toEqual([{ id: 900, alt: product.title }]);
    } finally {
      process.chdir(cwd);
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  it('should-fix: an /uploads file LOST from disk but in the map stays on Shopify by id (not dropped)', async () => {
    const upload = '/uploads/products/lost-file.jpg'; // does not exist on disk
    liveImages = [{ id: 900, src: `${CDN}lost-file_1a2b.jpg`, position: 1 }];
    installFetch();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await service.updateProduct({ ...product, tenantId: 't1', images: [upload],
      metadata: { shopifyImageIds: [900], shopifyImageIdByUrl: { [upload]: 900 } } });
    expect(put().body.product.images).toEqual([{ id: 900, alt: product.title }]);
    expect(result.warnings.join(' ')).not.toMatch(/kept|NOT updated/);
  });

  it('a mapped id that is gone from Shopify, file lost too: nothing to send for it, no bogus id', async () => {
    const upload = '/uploads/products/lost-file.jpg';
    liveImages = [{ id: 11, src: img1, position: 1 }];
    installFetch();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await service.updateProduct({ ...product, tenantId: 't1', images: [img1, upload],
      metadata: { shopifyImageIds: [11, 900], shopifyImageIdByUrl: { [img1]: 11, [upload]: 900 } } });
    expect(put().body.product.images).toEqual([{ id: 11, alt: product.title }]);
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

describe('Sync + backfill (source checks)', () => {
  const sync = readFileSync('server/services/shopify-import.service.ts', 'utf8').replace(/\r\n/g, '\n');
  it('Sync reads up to 250 images with ids and warns past 250', () => {
    expect(sync).not.toContain('images(first: 10)');
    expect(sync.match(/images\(first: 250\) \{\n\s*edges \{\n\s*node \{\n\s*id\n/g)?.length).toBe(2);
    expect(sync.match(/pageInfo \{ hasNextPage \}/g)?.length).toBe(2);
  });
  it('Sync stores shopifyImageIds and counts a missing/different set as a change', () => {
    expect(sync).toContain('|| imageAltsChanged || imageIdsChanged) {');
    expect(sync).toContain('shopifyImageIds: newImageIds,');
    expect(sync).toContain('shopifyImageIds: syncedImageIds(shopifyProduct),');
  });
  const bf = readFileSync('server/scripts/backfill-shopify-image-ids.ts', 'utf8');
  it('backfill: dry run by default, one key only, never overwrites an existing set', () => {
    expect(bf).toContain('const apply = args.includes("--apply");');
    expect(bf).toContain("set metadata = coalesce(metadata, '{}'::jsonb)");
    expect(bf).toContain("|| jsonb_build_object('shopifyImageIds', ${JSON.stringify(ids)}::jsonb,");
    expect(bf).toContain("and not (coalesce(metadata, '{}'::jsonb) ? 'shopifyImageIds')");
    expect(bf).toContain('if (readShopifyImageIds(r.metadata) !== null) { c.alreadyHasSet++; continue; }');
    expect(bf).toContain("where tenant_id = ${tenant} order by id");
    expect(bf).toContain('if ((r.images ?? []).some((u) => !isShopifyCdnUrl(u))) { c.skippedNonShopifyImage++; continue; }');
    expect(bf).not.toMatch(/method:\s*"(PUT|POST|DELETE)"/);
  });
});
