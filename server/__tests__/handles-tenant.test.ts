/**
 * #23: handle writes are limited to the caller's tenant. Storage and Shopify
 * services are mocked; the real route module is mounted.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import supertest from 'supertest';
import { createTestApp, createMockUser, requireAuth, requireRole } from './test-helpers';

const storageMock = vi.hoisted(() => ({
  updateProductHandle: vi.fn(),
  batchUpdateHandles: vi.fn(),
}));
vi.mock('../storage', () => ({ storage: storageMock }));
vi.mock('../db', () => ({ db: {} }));
vi.mock('../shopify', () => ({ shopifyService: {} }));
vi.mock('../services/shopify-publish.service', () => ({ shopifyPublishService: {} }));
vi.mock('../services/shopify-import.service', () => ({ shopifyImportService: {} }));

import { registerHandleRoutes } from '../routes/handles.routes';

function appFor(user: any) {
  const app = createTestApp(user);
  registerHandleRoutes(app as any, requireAuth, requireRole);
  return app;
}

describe('handle writes are tenant-scoped (#23)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('PUT /api/products/:id/handle passes the caller tenant to storage', async () => {
    storageMock.updateProductHandle.mockResolvedValue({ id: 'p1', handle: 'new-handle' });
    const res = await supertest(appFor(createMockUser({ tenantId: 'tenant-1' })))
      .put('/api/products/p1/handle').send({ handle: 'new-handle' });
    expect(res.status).toBe(200);
    expect(storageMock.updateProductHandle).toHaveBeenCalledWith('tenant-1', 'p1', 'new-handle');
  });

  it("another tenant's product id is 404, not updated", async () => {
    storageMock.updateProductHandle.mockResolvedValue(undefined);
    const res = await supertest(appFor(createMockUser({ tenantId: 'tenant-2' })))
      .put('/api/products/p1/handle').send({ handle: 'new-handle' });
    expect(res.status).toBe(404);
    expect(storageMock.updateProductHandle).toHaveBeenCalledWith('tenant-2', 'p1', 'new-handle');
  });

  it('a user without a tenant gets 401 and nothing is written', async () => {
    const res = await supertest(appFor(createMockUser({ tenantId: null })))
      .put('/api/products/p1/handle').send({ handle: 'new-handle' });
    expect(res.status).toBe(401);
    expect(storageMock.updateProductHandle).not.toHaveBeenCalled();
  });

  it('batch update passes the caller tenant to storage', async () => {
    storageMock.batchUpdateHandles.mockResolvedValue({ success: 1, failures: [{ productId: 'other', error: 'Product not found' }] });
    const res = await supertest(appFor(createMockUser({ tenantId: 'tenant-1' })))
      .post('/api/products/handles/batch-update').send({ updates: [{ productId: 'p1', handle: 'a' }, { productId: 'other', handle: 'b' }] });
    expect(res.status).toBe(200);
    expect(storageMock.batchUpdateHandles).toHaveBeenCalledWith('tenant-1', [{ productId: 'p1', handle: 'a' }, { productId: 'other', handle: 'b' }]);
    expect(res.body.failures).toEqual([{ productId: 'other', error: 'Product not found' }]);
  });
});
