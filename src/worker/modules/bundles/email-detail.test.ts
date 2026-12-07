import { describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { passDetails } from './email-detail.ts';

const CODE = 'SC-7Q4M-ROLL';
const stored: Record<string, string | null> = {
  a: JSON.stringify({ generic: { headerFields: [{ key: 'tier', label: 'Tier', value: 'Plus' }] } }),
  b: JSON.stringify({ generic: { headerFields: [{ key: 'tier', label: 'Tier', value: 'Pro' }] } }),
  bound: JSON.stringify({
    generic: { headerFields: [{ key: 'ref', label: 'Ref', value: `No. ${CODE}` }] },
  }),
  gone: null,
};
const rollingIds = new Set(['bound']);

vi.mock('../public/repo.ts', () => ({
  passJsonAtVersion: async (_db: unknown, id: string) => stored[id] ?? null,
}));
vi.mock('../passes/stored-pass-json.ts', async (orig) => ({
  ...(await orig<typeof import('../passes/stored-pass-json.ts')>()),
  scanCodeOf: async () => CODE,
}));
vi.mock('../passes/rolling-holder.ts', async (orig) => ({
  ...(await orig<typeof import('../passes/rolling-holder.ts')>()),
  isRollingPass: async (_db: unknown, ids: readonly string[]) =>
    new Set(ids.filter((id) => rollingIds.has(id))),
}));

const error = vi.fn();
const ctx = { env: { DB: {} }, log: { error } } as unknown as ServiceContext;
const pass = (id: string) => ({
  id,
  orgId: 'org-1',
  version: 1,
  displayTitle: 'Maya Chen',
  scanCodeDigest: CODE,
});

describe('passDetails', () => {
  it('names each pass by its tier, in order', async () => {
    expect(await passDetails(ctx, [pass('a'), pass('b')])).toEqual(['Tier: Plus', 'Tier: Pro']);
  });

  it('is null for a pass without a stored version', async () => {
    expect(await passDetails(ctx, [pass('gone')])).toEqual([null]);
  });

  it('never prints the static scan code of a rolling pass', async () => {
    const [line] = await passDetails(ctx, [pass('bound')]);
    expect(line ?? '').not.toContain(CODE);
    expect(error).toHaveBeenCalledWith('holder.rolling_static_bound', {
      orgId: 'org-1',
      code: 'ROLLING_STATIC_BOUND',
    });
  });
});
