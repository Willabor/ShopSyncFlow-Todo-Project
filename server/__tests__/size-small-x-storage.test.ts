/**
 * storage.createProductVariant: a stale "34W X 32L" row counts as the same
 * variant as a new "34W x 32L", so a re-import throws instead of adding a
 * second variant. Fake db: no connection.
 */
import { describe, it, expect, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const h = vi.hoisted(() => ({ where: [] as any[], inserted: [] as any[], existing: [] as any[] }));
vi.mock("../db", () => {
  const chain: any = {
    select: () => chain,
    from: () => chain,
    where: (c: any) => { h.where.push(c); return chain; },
    limit: async () => h.existing,
    insert: () => ({ values: (v: any) => { h.inserted.push(v); return { returning: async () => [v] }; } }),
  };
  return { db: chain, pool: {} };
});

import { storage } from "../storage";

describe("createProductVariant duplicate check", () => {
  it("looks for both spellings of the size and saves small x", async () => {
    h.where.length = 0; h.inserted.length = 0; h.existing = [];
    await storage.createProductVariant({ productId: "p1", title: "Blue / 34W X 32L", option1: "Blue", option2: "34W X 32L", option3: null } as any);
    const { params } = new PgDialect().sqlToQuery(h.where[0]);
    expect(params).toEqual(expect.arrayContaining(["p1", "Blue", "34W x 32L", "34W X 32L"]));
    expect(h.inserted[0]).toMatchObject({ option2: "34W x 32L", title: "Blue / 34W x 32L" });
  });

  it("throws when a stale capital-X row exists (the fake db returns it)", async () => {
    h.where.length = 0; h.inserted.length = 0; h.existing = [{ id: "old", option2: "34W X 32L" }];
    await expect(storage.createProductVariant({ productId: "p1", option1: "Blue", option2: "34W x 32L", option3: null } as any))
      .rejects.toThrow(/already exists/);
    expect(h.inserted).toEqual([]);
  });
});
