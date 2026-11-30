import { beforeAll, describe, expect, it, vi } from 'vitest';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { run } from '../../platform/db.ts';
import type { BroadcastKit } from '../broadcasts/test-kit.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { SECOND_ID } from './identity-move-resolver-test-fixtures.ts';
import { previewIdentityMove, startIdentityMove } from './identity-move-start.ts';
import {
  ADMIN,
  count,
  moveKit,
  orgWithPasses,
  passOf,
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

  it('scopes by brand: absent is any, null is the organization, an id is that brand', async () => {
    const { org, passes } = await orgWithPasses(kit, 3);
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES ('sc-brand', ?, 'Scoped', '{}', 'active', 1, ?, ?)`,
      [org.id, now, now],
    );
    const branded = passes[0] as NonNullable<(typeof passes)[0]>;
    await withoutTrigger(kit.env.DB, 'passes_brand_immutable', () =>
      run(kit.env.DB, 'UPDATE passes SET brand_id = ? WHERE id = ?', ['sc-brand', branded.id]),
    );
    const base = { orgId: org.id, fromIdentityId: 'platform', toIdentityId: SECOND_ID };
    const ctx = jobCtxOf(kit);
    expect((await previewIdentityMove(ctx, base)).passes).toBe(3);
    expect((await previewIdentityMove(ctx, { ...base, brandId: null })).passes).toBe(2);
    expect((await previewIdentityMove(ctx, { ...base, brandId: 'sc-brand' })).passes).toBe(1);

    const op = await startIdentityMove(ctx, ADMIN, { ...base, brandId: null });
    await runMove(kit, op);
    expect((await passOf(kit, branded.id)).identityId).toBe('platform');
    expect(
      await count(kit, 'SELECT COUNT(*) AS n FROM pass_moves WHERE old_pass_id = ?', branded.id),
    ).toBe(0);
  });
});
