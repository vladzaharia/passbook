import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../../test/helpers/index.ts';
import { first as firstRow, run } from '../../../platform/db.ts';
import { assistantRunContext } from '../../../workflows/assistant-run-context.ts';
import { applyCreate, assertTemplateSlot } from './apply.ts';
import { saveDraft } from './repo-draft.ts';
import { SAMPLE, STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';
import type { ToolScope } from './types.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const fresh = async () => (await makeOrg(t.kit.f)).id;
const ALL: ('template_author' | 'template_reviewer' | 'template_publisher' | 'pass_operator')[] = [
  'template_author',
  'template_reviewer',
  'template_publisher',
  'pass_operator',
] as const;
const job = (runId: string) => assistantRunContext(t.kit.env, { runId }, undefined, t.kit.clock);
const again = (ctx: ReturnType<typeof job>, scope: ToolScope) => applyCreate(ctx, scope);
const one = async (sql: string, params: unknown[]) =>
  (await firstRow<{ v: unknown }>(t.kit.env.DB, sql, params as never[]))?.v;
const count = async (table: string, orgId: string) =>
  Number(await one(`SELECT COUNT(*) AS v FROM ${table} WHERE org_id = ?`, [orgId]));
const draft = {
  base: { blueprintId: STORE },
  ops: [{ op: 'sample-set', sample: SAMPLE }],
  testInput: SAMPLE,
};

describe('applyCreate', () => {
  it('forks, releases in Test and makes the Test pass, once', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: ALL });
    const ctx = job(s.scope.runId);
    const first = await applyCreate(ctx, s.scope);
    expect(first.releaseId).toEqual(expect.any(String));
    expect(first.passId).toEqual(expect.any(String));
    const thread = await one('SELECT result_template_id AS v FROM ai_threads WHERE id = ?', [
      `th-${s.scope.runId}`,
    ]);
    expect(thread).toBe(first.templateId);
    expect(await again(ctx, s.scope)).toEqual(first);
    expect(await count('templates', s.scope.orgId)).toBe(1);
    expect(await count('template_releases', s.scope.orgId)).toBe(1);
    expect(
      await one('SELECT mode AS v FROM template_releases WHERE org_id = ?', [s.scope.orgId]),
    ).toBe('test');
    expect(await one('SELECT mode AS v FROM passes WHERE org_id = ?', [s.scope.orgId])).toBe(
      'test',
    );
    expect(await count('passes', s.scope.orgId)).toBe(1);
  });

  it('adopts the run template by id after a crash before the commit', async () => {
    const stored = { ...draft, applied: { templateId: 'tpl-crash-before' } };
    const s = await t.start({ draft: stored, orgId: await fresh(), roles: ALL });
    const ctx = job(s.scope.runId);
    expect((await applyCreate(ctx, s.scope)).templateId).toBe('tpl-crash-before');
    expect(await count('templates', s.scope.orgId)).toBe(1);
  });

  it('resumes after a crash between the commit and the saved progress', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: ALL });
    const ctx = job(s.scope.runId);
    const first = await applyCreate(ctx, s.scope);
    await saveDraft(
      t.kit.env.DB,
      s.scope.orgId,
      s.scope.runId,
      { ...draft, applied: { templateId: first.templateId } },
      1,
    );
    expect(await applyCreate(ctx, s.scope)).toEqual(first);
    expect(await count('templates', s.scope.orgId)).toBe(1);
    expect(await count('template_releases', s.scope.orgId)).toBe(1);
    expect(await count('passes', s.scope.orgId)).toBe(1);
  });

  it('never adopts a template by name when the id is lost', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: ALL });
    const ctx = job(s.scope.runId);
    await applyCreate(ctx, s.scope);
    await saveDraft(t.kit.env.DB, s.scope.orgId, s.scope.runId, draft, 1);
    await expect(applyCreate(ctx, s.scope)).rejects.toMatchObject({ code: 'TEMPLATE_EXISTS' });
    expect(await count('templates', s.scope.orgId)).toBe(1);
  });

  it('ends at the template for an author who cannot review and publish', async () => {
    const s = await t.start({ draft, orgId: await fresh(), roles: ['template_author'] });
    const out = await applyCreate(job(s.scope.runId), s.scope);
    expect(out).toMatchObject({ releaseId: null, passId: null });
    expect(await count('template_releases', s.scope.orgId)).toBe(0);
    expect(await count('templates', s.scope.orgId)).toBe(1);
  });

  it('ends at the release without passes:operate', async () => {
    const s = await t.start({
      draft,
      orgId: await fresh(),
      roles: ['template_author', 'template_reviewer', 'template_publisher'],
    });
    const out = await applyCreate(job(s.scope.runId), s.scope);
    expect(out.releaseId).toEqual(expect.any(String));
    expect(out.passId).toBeNull();
    expect(await count('passes', s.scope.orgId)).toBe(0);
  });

  it('refuses a principal demoted before apply', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    await run(t.kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
      t.kit.clock.now(),
      s.userId,
    ]);
    await expect(applyCreate(t.ctx, s.scope)).rejects.toMatchObject({
      status: 403,
      code: 'AI_PRINCIPAL_REVOKED',
    });
  });
});

describe('assertTemplateSlot', () => {
  it('passes with room and refuses a full org with FEATURE_LIMIT_REACHED', async () => {
    const orgId = t.kit.other.id;
    await assertTemplateSlot(t.ctx, orgId);
    await run(
      t.kit.env.DB,
      'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [orgId, 'templates', '0', t.kit.clock.now()],
    );
    await expect(assertTemplateSlot(t.ctx, orgId)).rejects.toMatchObject({
      code: 'FEATURE_LIMIT_REACHED',
    });
  });
});
