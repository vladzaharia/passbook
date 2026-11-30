import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../../test/helpers/index.ts';
import { first as firstRow, run } from '../../../platform/db.ts';
import { assistantRunContext } from '../../../workflows/assistant-run-context.ts';
import { beforeBatch } from '../../scan/batch-interceptor-test-support.ts';
import { hasTemplateAuthority } from '../../templates/repo-authority.ts';
import { applyCreate } from './apply.ts';
import { memberAuthority } from './apply-fork.ts';
import { SAMPLE, STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const ALL = [
  'template_author',
  'template_reviewer',
  'template_publisher',
  'pass_operator',
] as const;
const draft = {
  base: { blueprintId: STORE },
  ops: [{ op: 'sample-set', sample: SAMPLE }],
  testInput: SAMPLE,
};
const fresh = async () => (await makeOrg(t.kit.f)).id;
const job = (runId: string) => assistantRunContext(t.kit.env, { runId }, undefined, t.kit.clock);
const one = async (sql: string, params: unknown[]) =>
  (await firstRow<{ v: unknown }>(t.kit.env.DB, sql, params as never[]))?.v;
const templates = async (orgId: string) =>
  Number(await one('SELECT COUNT(*) AS v FROM templates WHERE org_id = ?', [orgId]));

describe('applyCreate under the run authority', () => {
  it('releases the version the fork committed, not a head added since', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: [...ALL] });
    const ctx = job(s.scope.runId);
    const crashed = await beforeBatch(
      t.kit.env,
      'INTO template_candidates',
      async (db) => {
        await run(db, 'UPDATE templates SET head_version = ? WHERE org_id = ?', [
          'v-co-author',
          s.scope.orgId,
        ]);
        throw new Error('crash before the release');
      },
      () => applyCreate(ctx, s.scope).catch(() => null),
    );
    expect(crashed.fired).toBe(true);
    const pinned = (await t.draftOf(s.scope))?.applied?.versionId;
    expect(pinned).toEqual(expect.any(String));
    expect(pinned).not.toBe('v-co-author');
    const out = await applyCreate(ctx, s.scope);
    expect(
      await one('SELECT version AS v FROM template_releases WHERE id = ?', [out.releaseId]),
    ).toBe(pinned);
  });

  it('runs with no session row for the member', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: [...ALL] });
    await run(t.kit.env.DB, 'DELETE FROM sessions WHERE user_id = ?', [s.userId]);
    const out = await applyCreate(job(s.scope.runId), s.scope);
    expect(out.passId).toEqual(expect.any(String));
  });

  it('refuses the commit when the membership is revoked after the pre-check', async () => {
    const orgId = await fresh();
    const s = await t.start({ draft, orgId, roles: [...ALL] });
    const { fired } = await beforeBatch(
      t.kit.env,
      'INTO templates',
      (db) =>
        run(db, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
          t.kit.clock.now(),
          s.userId,
        ]),
      () => expect(applyCreate(job(s.scope.runId), s.scope)).rejects.toThrow(),
    );
    expect(fired).toBe(true);
    expect(await templates(orgId)).toBe(0);
  });

  it('refuses the commit when the user access revision moves after the pre-check', async () => {
    const orgId = await fresh();
    const s = await t.start({ draft, orgId, roles: [...ALL] });
    const { fired } = await beforeBatch(
      t.kit.env,
      'INTO templates',
      (db) =>
        run(db, 'UPDATE users SET access_revision = access_revision + 1 WHERE id = ?', [s.userId]),
      () => expect(applyCreate(job(s.scope.runId), s.scope)).rejects.toThrow(),
    );
    expect(fired).toBe(true);
    expect(await templates(orgId)).toBe(0);
  });

  it('the deferred predicate fails once the user access revision moves', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: [...ALL] });
    const authority = memberAuthority(s.scope, 'templates:author');
    const now = t.kit.clock.now();
    expect(await hasTemplateAuthority(t.kit.env.DB, authority, now, true)).toBe(true);
    await run(t.kit.env.DB, 'UPDATE users SET access_revision = access_revision + 1 WHERE id = ?', [
      s.userId,
    ]);
    expect(await hasTemplateAuthority(t.kit.env.DB, authority, now, true)).toBe(false);
  });
});
