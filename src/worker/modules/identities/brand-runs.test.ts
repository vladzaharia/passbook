import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { refusedWhen, setLimit } from '../../../../test/helpers/limits.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { loadApple } from '../orgs/pass-setup-load.ts';
import { stepHandle } from './provision-handle.ts';
import { insertRun, latestRunStates } from './repo-runs.ts';

let env: AppEnv;
beforeAll(async () => {
  env = await makeEnv();
});

let n = 0;
const brand = async (orgId: string, name: string) => {
  const id = `br-${++n}`;
  await run(
    env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, 1, 1)`,
    [id, orgId, name],
  );
  return id;
};

/** An open Apple provision run for a brand (null: the org itself). */
const open = async (orgId: string, brandId: string | null) => {
  const id = `run-${++n}`;
  await insertRun(env.DB, {
    id,
    orgId,
    brandId,
    kind: 'provision',
    targetType: brandId ? 'brand' : 'org',
    targetId: brandId ?? orgId,
    createdBy: null,
    ref: {},
    now: 1,
  });
  return id;
};

const setup = async (limit: number, slug = 'henrys') => {
  const org = await makeOrg(fixtures(env), { preset: 'premium', slug });
  await setLimit(env.DB, org.id, 'identity.managed', limit);
  return { org, ctx: createServiceContext(env) };
};

describe('Apple runs per brand', () => {
  it('gives a 2nd brand org+brand as its handle and leaves the org default alone', async () => {
    const { org, ctx } = await setup(3);
    expect(await stepHandle(ctx, await open(org.id, null))).toBe('henrys');
    const b = await brand(org.id, 'Kids Club');
    expect(await stepHandle(ctx, await open(org.id, b))).toBe('henryskidsclub');
    const row = await first<{ d: string | null }>(
      env.DB,
      'SELECT default_identity_id AS d FROM orgs WHERE id = ?',
      [org.id],
    );
    expect(row?.d).toBeNull();
  });

  it('refuses a 4th Apple ID at the limit, with 3 runs open', async () => {
    const { org, ctx } = await setup(3, 'acme');
    const runs = [await open(org.id, null)];
    for (const name of ['Alpha', 'Beta', 'Gamma'])
      runs.push(await open(org.id, await brand(org.id, name)));
    for (const id of runs.slice(0, 3)) await stepHandle(ctx, id);
    expect(await refusedWhen(() => stepHandle(ctx, runs[3] as string))).toMatchObject({
      code: 'FEATURE_LIMIT_REACHED',
      feature: 'identity.managed',
      limit: 3,
    });
  });

  it('lets exactly one of two racing runs take the last slot', async () => {
    const { org, ctx } = await setup(3, 'bolt');
    await stepHandle(ctx, await open(org.id, null));
    await stepHandle(ctx, await open(org.id, await brand(org.id, 'One')));
    const a = await open(org.id, await brand(org.id, 'Two'));
    const b = await open(org.id, await brand(org.id, 'Three'));
    const settled = await Promise.allSettled([stepHandle(ctx, a), stepHandle(ctx, b)]);
    expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    const lost = settled.find((s) => s.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: 'FEATURE_LIMIT_REACHED' });
    const held = await first<{ n: number }>(
      env.DB,
      'SELECT COUNT(*) AS n FROM identity_handles WHERE org_id = ?',
      [org.id],
    );
    expect(held?.n).toBe(3);
  });

  it('never gives a handle a brand reserved, or a retired ID used, to another run', async () => {
    const { org, ctx } = await setup(5, 'crow');
    const a = await brand(org.id, 'Club');
    expect(await stepHandle(ctx, await open(org.id, a))).toBe('crowclub');
    const twin = await brand(org.id, 'Club');
    expect(await stepHandle(ctx, await open(org.id, twin))).toBe('crowclub2');
    const gone = await brand(org.id, 'Gone');
    await run(
      env.DB,
      `INSERT INTO identity_handles (handle, org_id, brand_id, reserved_at) VALUES ('crowold', ?, ?, 1)`,
      [org.id, gone],
    );
    await run(
      env.DB,
      `INSERT INTO signing_identities
         (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, issuing, created_at, provenance, rotation, cert_pem, handle, retired_at, brand_id)
       VALUES (?, ?, 'm', 'pass.mobile.passbook.crowold', 'T', 'env', 'RETIRED', 0, 0, 1, 'managed', 'auto', 'PEM', 'crowold', 2, ?)`,
      [`ret-${org.id}`, org.id, gone],
    );
    const old = await brand(org.id, 'Old');
    expect(await stepHandle(ctx, await open(org.id, old))).toBe('crowold2');
  });

  it('reports the brand run in latestRunStates', async () => {
    const { org } = await setup(3, 'dune');
    const b = await brand(org.id, 'Reported');
    await open(org.id, b);
    const states = await latestRunStates(env.DB, [], [org.id], [b]);
    expect(states.get(`brand:${b}`)).toBe('queued');
    expect(states.has(`org:${org.id}`)).toBe(false);
  });

  it('reports the brand run, not the org run, in the pass setup', async () => {
    const { org, ctx } = await setup(3, 'echo');
    const b = await brand(org.id, 'Wing');
    await open(org.id, null);
    const brandRun = await open(org.id, b);
    const forBrand = await loadApple(ctx, org.id, 'live', true, b);
    expect(forBrand.run).toMatchObject({ id: brandRun, brandId: b, targetType: 'brand' });
    const forOrg = await loadApple(ctx, org.id, 'live', true);
    expect(forOrg.run).toMatchObject({ brandId: null, targetType: 'org' });
  });
});
