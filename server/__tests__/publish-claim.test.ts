/**
 * #11 race: the publish route claims the product with one conditional UPDATE
 * (storage.claimPublish). Storage and the publish service are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import supertest from 'supertest';
import { createTestApp, createMockUser, requireAuth, requireRole } from './test-helpers';
import { PUBLISH_STALE_AFTER_MS } from '../../shared/publish-lock';

const storageMock = vi.hoisted(() => ({
  getProduct: vi.fn(),
  claimPublish: vi.fn(),
  updateProduct: vi.fn(),
}));
const publishMock = vi.hoisted(() => ({ publishProduct: vi.fn(), updateProduct: vi.fn() }));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../db', () => ({ db: {} }));
vi.mock('../shopify', () => ({ shopifyService: {} }));
vi.mock('../services/shopify-publish.service', () => ({ shopifyPublishService: publishMock }));
vi.mock('../services/shopify-import.service', () => ({ shopifyImportService: {} }));

import { registerHandleRoutes } from '../routes/handles.routes';

const app = () => {
  const a = createTestApp(createMockUser({ tenantId: 'tenant-1' }));
  registerHandleRoutes(a as any, requireAuth, requireRole);
  return a;
};

describe('publish claim (#11 race)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storageMock.getProduct.mockResolvedValue({ id: 'p1', title: 'T', vendor: 'V', shopifyProductId: null, publishStatus: 'not_published' });
    storageMock.updateProduct.mockResolvedValue({ id: 'p1' });
    publishMock.publishProduct.mockResolvedValue({ shopifyProductId: 'gid://shopify/Product/1', shopifyAdminUrl: 'x', warnings: [] });
  });

  it('claims with a stale cutoff of 10 minutes ago, then publishes', async () => {
    storageMock.claimPublish.mockResolvedValue(true);
    const before = Date.now();
    const res = await supertest(app()).post('/api/products/p1/publish-to-shopify').send({ publishAsActive: false });
    expect(res.status).toBe(200);
    const [tenant, id, cutoff] = storageMock.claimPublish.mock.calls[0];
    expect([tenant, id]).toEqual(['tenant-1', 'p1']);
    expect(Math.abs((cutoff as Date).getTime() - (before - PUBLISH_STALE_AFTER_MS))).toBeLessThan(5000);
    expect(publishMock.publishProduct).toHaveBeenCalledTimes(1);
  });

  it('when the claim fails (a parallel or recent publish holds it): 409 and nothing is published', async () => {
    storageMock.claimPublish.mockResolvedValue(false);
    const res = await supertest(app()).post('/api/products/p1/publish-to-shopify').send({});
    expect(res.status).toBe(409);
    expect(publishMock.publishProduct).not.toHaveBeenCalled();
    expect(publishMock.updateProduct).not.toHaveBeenCalled();
    expect(storageMock.updateProduct).not.toHaveBeenCalled();
  });

  it('two requests at once: only the one that wins the claim publishes', async () => {
    storageMock.claimPublish.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const [a, b] = await Promise.all([
      supertest(app()).post('/api/products/p1/publish-to-shopify').send({}),
      supertest(app()).post('/api/products/p1/publish-to-shopify').send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(publishMock.publishProduct).toHaveBeenCalledTimes(1);
  });
});
