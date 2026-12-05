import { describe, it, expect } from 'vitest';
import {
  insertUserSchema,
  insertCollectionSchema,
  insertProductSchema,
  smartCollectionRulesSchema,
} from '@shared/schema';
import { productFormSchema } from '@shared/schemas/product-form.schema';
import { legacyZodMessages } from '../utils/zod-legacy-messages';

// Behaviour pinned during the zod 3 → 4 upgrade.

const PROD_TENANT_ID = '00000000-0000-0000-0000-000000000001';

describe('insertUserSchema', () => {
  it('accepts the production tenant id (not an RFC uuid)', () => {
    const parsed = insertUserSchema.parse({
      username: 'u',
      email: 'u@example.com',
      password: 'x',
      tenantId: PROD_TENANT_ID,
    });
    expect(parsed.tenantId).toBe(PROD_TENANT_ID);
  });

  it('still rejects a non-uuid tenant id', () => {
    expect(insertUserSchema.safeParse({ username: 'u', email: 'u@example.com', password: 'x', tenantId: 'nope' }).success).toBe(false);
  });
});

describe('collection updates (insertCollectionSchema.partial)', () => {
  const updateSchema = insertCollectionSchema.partial();

  it('an edit without shopifyType does not set it, so a smart collection stays smart', () => {
    const parsed = updateSchema.parse({ name: 'Renamed' });
    expect(parsed).not.toHaveProperty('shopifyType');
    const stored = { shopifyType: 'smart', name: 'Old' };
    expect({ ...stored, ...parsed }.shopifyType).toBe('smart');
  });

  it('disjunctive: true stays true', () => {
    const rule = { column: 'tag', relation: 'equals', condition: 'x' };
    expect(updateSchema.parse({ rules: { rules: [rule], disjunctive: true } }).rules?.disjunctive).toBe(true);
    expect(smartCollectionRulesSchema.parse({ rules: [rule], appliedDisjunctively: true }).disjunctive).toBe(true);
    expect(smartCollectionRulesSchema.parse({ rules: [rule] }).disjunctive).toBe(false);
  });
});

describe('user-visible messages keep zod 3 wording', () => {
  it('Content Studio: missing title says "Required"', () => {
    const r = insertProductSchema.safeParse({ vendor: 'V' }, { error: legacyZodMessages });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'title');
    expect(issue?.message).toBe('Required');
  });

  it('Content Studio: over-long shopifyCategoryId uses the old max wording', () => {
    const r = insertProductSchema.safeParse(
      { title: 't', vendor: 'V', shopifyCategoryId: 'x'.repeat(51) },
      { error: legacyZodMessages },
    );
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'shopifyCategoryId');
    expect(issue?.message).toBe('String must contain at most 50 character(s)');
  });

  it('Content Studio: custom handle messages are unchanged', () => {
    const r = insertProductSchema.safeParse({ title: 't', vendor: 'V', handle: 'Bad Handle' }, { error: legacyZodMessages });
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'handle');
    expect(issue?.message).toBe('Handle must contain only lowercase letters, numbers, and hyphens');
  });

  it('Product Edit: title over 300 uses the old wording', () => {
    const r = productFormSchema.safeParse({ title: 'x'.repeat(301) });
    expect(r.error!.issues[0].message).toBe('String must contain at most 300 character(s)');
  });
});
