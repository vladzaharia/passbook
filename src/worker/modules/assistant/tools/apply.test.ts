import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../../test/helpers/index.ts';
import { first, run } from '../../../platform/db.ts';
import { applyCreate, assertTemplateSlot } from './apply.ts';
import { loadDraft } from './repo-draft.ts';
import { SAMPLE, STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const fresh = async () => (await makeOrg(t.kit.f)).id;
const count = async (sql: string, ...args: string[]) =>
  (await first<{ n: number }>(t.kit.env.DB, sql, args))?.n;
const draft = {
  base: { blueprintId: STORE },
  ops: [{ op: 'sample-set', sample: SAMPLE }],
  testInput: SAMPLE,
};

describe('applyCreate', () => {
  it('makes a template, a Test release and a Test pass, even for a Live session', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    expect(s.scope.auth).toMatchObject({ mode: 'live' });
    const r = await applyCreate(t.ctx, s.scope);
    expect(r.passId).toBeTruthy();
    const pass = await first<{ mode: string; template_id: string }>(
      t.kit.env.DB,
      'SELECT mode, template_id FROM passes WHERE id = ?',
      [r.passId as string],
    );
    expect(pass).toEqual({ mode: 'test', template_id: r.templateId });
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM template_releases WHERE template_id = ? AND mode = 'test'",
        r.templateId,
      ),
    ).toBeGreaterThan(0);
  });

  it('is idempotent when run twice', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    const first = await applyCreate(t.ctx, s.scope);
    const again = await applyCreate(t.ctx, s.scope);
    expect(again).toEqual(first);
    expect(await count('SELECT COUNT(*) AS n FROM templates WHERE org_id = ?', s.scope.orgId)).toBe(
      1,
    );
    expect(
      await count(
        'SELECT COUNT(*) AS n FROM templates WHERE org_id = ? AND name = ?',
        s.scope.orgId,
        'Balance card',
      ),
    ).toBeGreaterThanOrEqual(1);
    expect(
      await count('SELECT COUNT(*) AS n FROM passes WHERE template_id = ?', first.templateId),
    ).toBe(1);
  });

  it('adopts the template of a crash between the template write and the progress write', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    const first = await applyCreate(t.ctx, s.scope);
    // The crash: the template exists, the run's progress was never written.
    await run(t.kit.env.DB, 'UPDATE ai_runs SET draft = ? WHERE id = ?', [
      JSON.stringify(draft),
      s.scope.runId,
    ]);
    const again = await applyCreate(t.ctx, s.scope);
    expect(again.templateId).toBe(first.templateId);
    expect(await count('SELECT COUNT(*) AS n FROM templates WHERE org_id = ?', s.scope.orgId)).toBe(
      1,
    );
  });

  it('does not make a second pass when only the pass step is replayed', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    const first = await applyCreate(t.ctx, s.scope);
    const stored = await loadDraft(t.kit.env.DB, s.scope.orgId, s.scope.runId);
    await run(t.kit.env.DB, 'UPDATE ai_runs SET draft = ? WHERE id = ?', [
      JSON.stringify({ ...stored, applied: { ...stored?.applied, passId: undefined } }),
      s.scope.runId,
    ]);
    const again = await applyCreate(t.ctx, s.scope);
    expect(again.passId).toBe(first.passId);
    expect(
      await count('SELECT COUNT(*) AS n FROM passes WHERE template_id = ?', first.templateId),
    ).toBe(1);
  });

  it('ends at the template when there is no test input', async () => {
    const s = await t.start({ draft: { base: draft.base, ops: draft.ops }, orgId: await fresh() });
    expect((await applyCreate(t.ctx, s.scope)).passId).toBeNull();
  });

  it('refuses without a draft', async () => {
    const s = await t.start();
    await expect(applyCreate(t.ctx, s.scope)).rejects.toMatchObject({ code: 'AI_NO_DRAFT' });
  });

  it('refuses a principal demoted before apply', async () => {
    const s = await t.start({ draft, orgId: await fresh() });
    await run(t.kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
      t.kit.clock.now(),
      s.userId,
    ]);
    await expect(applyCreate(t.ctx, s.scope)).rejects.toMatchObject({ status: 403 });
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
