import { describe, it, expect } from 'vitest';
import { publishAsActiveFor } from '@/lib/publish-status';

describe('publishAsActiveFor (#2: republish must not flip live products to draft)', () => {
  it('first publish is always a draft', () => {
    expect(publishAsActiveFor({ status: 'local_draft', publishStatus: 'not_published' })).toBe(false);
    expect(publishAsActiveFor({ status: 'active', publishStatus: 'not_published' })).toBe(false);
    expect(publishAsActiveFor({ status: 'active', publishStatus: null })).toBe(false);
  });

  it('update keeps an active product active', () => {
    expect(publishAsActiveFor({ status: 'active', publishStatus: 'published' })).toBe(true);
  });

  it('update keeps a draft product a draft', () => {
    expect(publishAsActiveFor({ status: 'draft', publishStatus: 'published' })).toBe(false);
  });

  it('retry after a failure keeps the current status', () => {
    expect(publishAsActiveFor({ status: 'active', publishStatus: 'failed' })).toBe(true);
    expect(publishAsActiveFor({ status: 'draft', publishStatus: 'failed' })).toBe(false);
  });
});
