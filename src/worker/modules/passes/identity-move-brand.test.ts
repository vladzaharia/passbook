import { beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import type { BroadcastKit } from '../broadcasts/test-kit.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { SECOND_ID } from './identity-move-resolver-test-fixtures.ts';
import { startIdentityMove } from './identity-move-start.ts';
import {
  ADMIN,
  moveKit,
  orgWithPasses,
  replacement,
  runMove,
} from './identity-move-test-fixtures.ts';

vi.mock('../identities/resolver.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../identities/resolver.ts')>();
  const { wrapResolver } = await import('./identity-move-resolver-test-fixtures.ts');
  return {
    ...original,
    createIdentityResolver: (...a: Parameters<typeof original.createIdentityResolver>) =>
      wrapResolver(original.createIdentityResolver(...a)),
  };
});

let kit: BroadcastKit;
beforeAll(async () => {
  kit = await moveKit();
});

describe('identity move to a brand', () => {
  it('gives the replacement the target brand', async () => {
    const { org, passes } = await orgWithPasses(kit, 1);
    const old = passes[0] as NonNullable<(typeof passes)[0]>;
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES ('mv-brand', ?, 'Kids Club', '{}', 'active', 1, ?, ?)`,
      [org.id, now, now],
    );
    const op = await startIdentityMove(jobCtxOf(kit), ADMIN, {
      orgId: org.id,
      fromIdentityId: 'platform',
      toIdentityId: SECOND_ID,
      toBrandId: 'mv-brand',
    });
    await runMove(kit, op);
    const next = await replacement(kit, old);
    expect(old.brandId).toBeNull();
    expect(next.brandId).toBe('mv-brand');
  });
});
