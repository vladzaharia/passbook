import { describe, expect, it, vi } from 'vitest';

vi.mock('@/web/admin/orgs/features/values.ts', async (orig) => {
  const real = await orig<typeof import('@/web/admin/orgs/features/values.ts')>();
  return {
    ...real,
    FEATURE_GROUPS: real.FEATURE_GROUPS.map((g) => ({
      ...g,
      keys: g.keys.filter((k) => k !== 'domains'),
    })),
  };
});

describe('buildMatrix with a key no group holds', () => {
  it('puts it in a last area, Other', async () => {
    const { buildMatrix } = await import('./matrix-model.ts');
    const { draftOf } = await import('./fixtures.ts');
    const m = buildMatrix({ draft: draftOf() });
    const last = m.areas.at(-1);
    expect(last?.title).toBe('Other');
    expect(last?.rows.map((r) => r.key)).toEqual(['domains']);
    expect(last?.counts.map((c) => c.on)).toEqual([0, 1, 1]);
  });
});
