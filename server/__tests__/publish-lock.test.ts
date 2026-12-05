import { describe, it, expect } from 'vitest';
import { isPublishInProgress, isPublishInterrupted, PUBLISH_STALE_AFTER_MS } from '../../shared/publish-lock';

const now = Date.parse('2026-12-05T12:00:00Z');
const ago = (ms: number) => new Date(now - ms).toISOString();

describe('publish lock (#11: a crashed publish must not block the product for good)', () => {
  it('a recent "publishing" is in progress: button disabled, server refuses a second publish', () => {
    const p = { publishStatus: 'publishing', updatedAt: ago(30_000) };
    expect(isPublishInProgress(p, now)).toBe(true);
    expect(isPublishInterrupted(p, now)).toBe(false);
  });

  it('an old "publishing" is interrupted: retry is offered and accepted', () => {
    const p = { publishStatus: 'publishing', updatedAt: ago(PUBLISH_STALE_AFTER_MS + 1) };
    expect(isPublishInProgress(p, now)).toBe(false);
    expect(isPublishInterrupted(p, now)).toBe(true);
  });

  it('works with Date objects (server) and ISO strings (client JSON)', () => {
    expect(isPublishInProgress({ publishStatus: 'publishing', updatedAt: new Date(now - 1000) }, now)).toBe(true);
    expect(isPublishInProgress({ publishStatus: 'publishing', updatedAt: ago(1000) }, now)).toBe(true);
  });

  it('"publishing" without a usable timestamp never blocks', () => {
    expect(isPublishInProgress({ publishStatus: 'publishing', updatedAt: null }, now)).toBe(false);
    expect(isPublishInterrupted({ publishStatus: 'publishing', updatedAt: 'garbage' }, now)).toBe(true);
  });

  it('other statuses are neither', () => {
    for (const publishStatus of ['published', 'failed', 'not_published', null]) {
      expect(isPublishInProgress({ publishStatus, updatedAt: ago(0) }, now)).toBe(false);
      expect(isPublishInterrupted({ publishStatus, updatedAt: ago(0) }, now)).toBe(false);
    }
  });
});
