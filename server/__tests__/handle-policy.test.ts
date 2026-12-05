import { describe, it, expect } from 'vitest';
import { shouldAutoRenameHandle } from '../utils/handle-policy';

describe('shouldAutoRenameHandle (#21: no silent handle drift on live products)', () => {
  const base = { newTitle: 'New Title', currentTitle: 'Old Title', explicitHandle: undefined, shopifyProductId: null };

  it('not on Shopify yet: a title change renames the handle (unchanged behaviour)', () => {
    expect(shouldAutoRenameHandle(base)).toBe(true);
  });
  it('on Shopify: a title change does NOT rename the local handle', () => {
    expect(shouldAutoRenameHandle({ ...base, shopifyProductId: 'gid://shopify/Product/1' })).toBe(false);
  });
  it('an explicit handle in the request is never overridden', () => {
    expect(shouldAutoRenameHandle({ ...base, explicitHandle: 'my-handle' })).toBe(false);
  });
  it('no title change: no rename', () => {
    expect(shouldAutoRenameHandle({ ...base, newTitle: 'Old Title' })).toBe(false);
    expect(shouldAutoRenameHandle({ ...base, newTitle: undefined })).toBe(false);
  });
});
