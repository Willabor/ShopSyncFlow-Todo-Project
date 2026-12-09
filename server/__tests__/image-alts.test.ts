import { describe, it, expect } from 'vitest';
import { readImageAlts, cleanImageAlts, altForImage, MAX_IMAGE_ALT_LENGTH } from '@shared/image-alts';

describe('image alt text helpers (#7b)', () => {
  it('reads the alt map from metadata and ignores malformed data', () => {
    expect(readImageAlts({ imageAlts: { a: ' Black tee front ', b: '', c: 5 } })).toEqual({ a: 'Black tee front' });
    expect(readImageAlts(null)).toEqual({});
    expect(readImageAlts({ imageAlts: ['x'] })).toEqual({});
    expect(readImageAlts({ styleNumber: 'KT26F548' })).toEqual({});
  });

  it('cleans for save: only current images, trimmed, capped, no empties', () => {
    const long = 'x'.repeat(MAX_IMAGE_ALT_LENGTH + 20);
    expect(cleanImageAlts({ a: ' front ', removed: 'gone', b: '   ', c: long }, ['a', 'b', 'c']))
      .toEqual({ a: 'front', c: 'x'.repeat(MAX_IMAGE_ALT_LENGTH) });
  });

  it('uses the image alt, else the fallback title', () => {
    expect(altForImage('a', { a: 'Front view' }, 'Title')).toBe('Front view');
    expect(altForImage('b', { a: 'Front view' }, 'Title')).toBe('Title');
  });
});
