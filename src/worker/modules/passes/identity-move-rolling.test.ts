import { beforeAll, describe, expect, it, vi } from 'vitest';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { first } from '../../platform/db.ts';
import type { BroadcastKit } from '../broadcasts/test-kit.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { armOnRegister } from './identity-move.ts';
import { SECOND_ID } from './identity-move-resolver-test-fixtures.ts';
import { sweepIdentityMoves } from './identity-move-sweep.ts';
import {
  DAY,
  moveKit,
  orgWithPasses,
  replacement,
  count as rows,
  startAndRun,
} from './identity-move-test-fixtures.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { updatePass } from './service.ts';

vi.mock('../identities/resolver.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../identities/resolver.ts')>();
  const { wrapResolver } = await import('./identity-move-resolver-test-fixtures.ts');
  return {
    ...original,
    createIdentityResolver: (...a: Parameters<typeof original.createIdentityResolver>) =>
      wrapResolver(original.createIdentityResolver(...a)),
  };
});

vi.mock('../../../passkit/template/scan-rolling.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../passkit/template/scan-rolling.ts')>()),
  rollingOf: () => ({ interval: 1800 }),
}));

/** Runs between the move reading the seed and its commit: a publish of the replacement lands in that gap. */
const race = vi.hoisted(() => ({
  hook: undefined as ((madeId: string) => Promise<void>) | undefined,
}));
vi.mock('./rolling-move.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./rolling-move.ts')>();
  return {
    ...original,
    rollingSeedForMove: async (...a: Parameters<typeof original.rollingSeedForMove>) => {
      const seed = await original.rollingSeedForMove(...a);
      await race.hook?.(a[2].id);
      return seed;
    },
  };
});

/** What each build of a pass was told about rolling: the replacement's builds come before its seed row. */
const builds = vi.hoisted(() => new Map<string, (boolean | undefined)[]>());
vi.mock('./builder.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./builder.ts')>();
  return {
    ...original,
    buildArtifact: (...a: Parameters<typeof original.buildArtifact>) => {
      const list = builds.get(a[1].passId) ?? [];
      list.push(a[1].rolling);
      builds.set(a[1].passId, list);
      return original.buildArtifact(...a);
    },
  };
});

let kit: BroadcastKit;
beforeAll(async () => {
  kit = await moveKit();
});

const seedRows = (passId: string) =>
  rows(kit, 'SELECT COUNT(*) AS n FROM pass_rolling WHERE pass_id = ?', passId);

/** Runs the move and lets it void the old pass: the holder adds the replacement, a day passes. */
async function moveAndVoid(orgId: string, old: Parameters<typeof replacement>[1]) {
  await startAndRun(kit, orgId);
  const made = await replacement(kit, old);
  await kit.device(old, 'dev-1', 'o'.repeat(64));
  await kit.device(made, 'dev-1', 'a'.repeat(64));
  await armOnRegister(jobCtxOf(kit), made.id);
  kit.clock.advance(DAY);
  await sweepIdentityMoves(jobCtxOf(kit));
  return made;
}

describe('identity move and rolling seeds', () => {
  it('seeds the replacement of a rolling pass and drops the old seed', async () => {
    const { org, passes } = await orgWithPasses(kit, 1);
    const [old] = passes;
    if (!old) throw new Error('Missing seeded pass');
    await startRolling(kit, old);
    const made = await moveAndVoid(org.id, old);
    expect(made.identityId).toBe(SECOND_ID);
    expect(await seedRows(made.id)).toBe(1);
    expect(await seedRows(old.id)).toBe(0);
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM pass_rolling_state WHERE pass_id = ?', [made.id]),
    ).not.toBeNull();
  });

  it('builds the replacement of a rolling pass as rolling, and one of a plain pass as plain', async () => {
    const { org, passes } = await orgWithPasses(kit, 2);
    const [rolls, plain] = passes;
    if (!rolls || !plain) throw new Error('Missing seeded pass');
    await startRolling(kit, rolls);
    await startAndRun(kit, org.id);
    const first = await replacement(kit, rolls);
    const second = await replacement(kit, plain);
    expect(builds.get(first.id)?.[0]).toBe(true);
    expect(builds.get(second.id)?.[0]).not.toBe(true);
  });

  it('gives an org without passes.rolling a static replacement', async () => {
    const { org, passes } = await orgWithPasses(kit, 1);
    const [old] = passes;
    if (!old) throw new Error('Missing seeded pass');
    await startRolling(kit, old);
    await setLimit(kit.env.DB, org.id, 'passes.rolling', 0);
    const made = await moveAndVoid(org.id, old);
    expect(builds.get(made.id)?.[0]).not.toBe(true);
    expect(await seedRows(made.id)).toBe(0);
    expect(await seedRows(old.id)).toBe(0);
  });

  it('keeps the seed when the replacement is published during the move (M2 fence)', async () => {
    const { org, passes } = await orgWithPasses(kit, 1);
    const [old] = passes;
    if (!old) throw new Error('Missing seeded pass');
    await startRolling(kit, old);
    const version = (id: string) => rows(kit, 'SELECT version AS n FROM passes WHERE id = ?', id);
    let before = 0;
    race.hook = async (madeId) => {
      race.hook = undefined;
      before = await version(madeId);
      await updatePass(
        jobCtxOf(kit),
        { type: 'system', id: null },
        madeId,
        { input: { memberName: 'Raced' } },
        { scope: null },
      );
    };
    const made = await moveAndVoid(org.id, old);
    expect(race.hook).toBeUndefined();
    expect(await version(made.id)).toBeGreaterThan(before);
    expect(await seedRows(made.id)).toBe(1);
    expect(await seedRows(old.id)).toBe(0);
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM pass_rolling_state WHERE pass_id = ?', [made.id]),
    ).not.toBeNull();
  });
});
