import { beforeAll, describe, expect, it } from 'vitest';
import { ASSISTANT_OP_NAMES } from '../../../../shared/designer-ops/index.ts';
import { first, run } from '../../../platform/db.ts';
import { makePng } from '../../templates/package/fixtures.ts';
import { SAMPLE, STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const sample = { op: 'meta', name: 'Gym' };
const parsed = (content: string) =>
  JSON.parse(content) as { source?: string; data?: unknown; ok?: boolean };

describe('get_blueprint and get_template', () => {
  it('returns a blueprint inside a data envelope', async () => {
    const r = await (await t.start()).use('get_blueprint', { id: STORE });
    expect(r.isError).toBe(false);
    expect(parsed(r.content).source).toBeTruthy();
  });

  it('refuses a template id as a blueprint, and a blueprint id as a template', async () => {
    const s = await t.start();
    const made = await t.kit.post(`/${STORE}/use`, { orgId: t.kit.org.id, name: 'Mine' });
    const { id } = (await made.json()) as { id: string };
    expect((await s.use('get_blueprint', { id })).isError).toBe(true);
    expect((await s.use('get_template', { id: STORE })).content).toContain('TEMPLATE_NOT_FOUND');
  });

  it('answers not found for an archived blueprint', async () => {
    const s = await t.start();
    const made = await t.kit.post(`/${STORE}/use`, { orgId: t.kit.org.id, name: 'Old' });
    const { id } = (await made.json()) as { id: string };
    await run(t.kit.env.DB, 'UPDATE templates SET blueprint = 1 WHERE id = ?', [id]);
    expect((await s.use('get_blueprint', { id })).isError).toBe(false);
    await run(t.kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [id]);
    const r = await s.use('get_blueprint', { id });
    expect(r).toMatchObject({ isError: true });
    expect(r.content).toContain('TEMPLATE_NOT_FOUND');
  });

  it("reads an own template and answers not found for another org's", async () => {
    const made = await t.kit.post(`/${STORE}/use`, { orgId: t.kit.org.id, name: 'Own' });
    const { id } = (await made.json()) as { id: string };
    const own = await (await t.start()).use('get_template', { id });
    expect(own.isError).toBe(false);
    const foreign = await (await t.start({ orgId: t.kit.other.id })).use('get_template', { id });
    expect(foreign).toMatchObject({ isError: true });
    expect(foreign.content).toContain('TEMPLATE_NOT_FOUND');
  });

  it('refuses unknown input keys', async () => {
    const r = await (await t.start()).use('get_template', { id: 'x', orgId: t.kit.other.id });
    expect(r).toMatchObject({ isError: true });
    expect(r.content).toContain('INPUT_INVALID');
  });
});

describe('check_draft', () => {
  it('stores a valid draft on the run', async () => {
    const s = await t.start();
    const r = await s.use('check_draft', { base: { blueprintId: STORE }, ops: [sample] });
    expect(r.isError).toBe(false);
    expect(parsed(r.content).ok).toBe(true);
    const out = parsed(r.content) as { source?: string; data?: { fields?: unknown } };
    expect(out.source).toBe('check_draft');
    expect(Array.isArray(out.data?.fields)).toBe(true);
    expect(Object.keys(out).sort()).toEqual(['data', 'ok', 'source']);
    expect((await t.draftOf(s.scope))?.ops).toEqual([sample]);
  });

  it('rejects a bad op as an error result and stores nothing', async () => {
    const s = await t.start();
    const r = await s.use('check_draft', { base: { blueprintId: STORE }, ops: [{ op: 'nope' }] });
    expect(r.isError).toBe(true);
    expect(await t.draftOf(s.scope)).toBeNull();
  });

  it('refuses ops outside the assistant allowlist', async () => {
    const outside = [
      { op: 'pass-prop', key: 'description', value: 'x' },
      { op: 'dict-prop', key: 'nfc', value: {} },
      { op: 'poster-repair' },
      { op: 'sample-set', sample: SAMPLE },
      { op: 'scan-display', display: {} },
      { op: 'access-enable' },
      { op: 'access-plan-add' },
      { op: 'wallets-class-key', expr: null },
    ];
    for (const op of outside) {
      expect(ASSISTANT_OP_NAMES as readonly string[], op.op).not.toContain(op.op);
      const s = await t.start();
      const r = await s.use('check_draft', { base: { blueprintId: STORE }, ops: [sample, op] });
      expect(r.isError, op.op).toBe(true);
      expect(r.content, op.op).toContain('not available to the assistant');
      expect(await t.draftOf(s.scope), op.op).toBeNull();
    }
  });

  it('keeps no image bytes in the stored draft and still builds from the run image', async () => {
    const s = await t.start();
    const key = `assistant-images/${t.kit.org.id}/img-1.png`;
    await t.kit.env.BUCKET.put(key, makePng(300, 90));
    await run(
      t.kit.env.DB,
      `INSERT INTO ai_images (id, org_id, owner, run_id, r2_key, width, height, size, created_at)
       VALUES ('img-1', ?, 'user:u', ?, ?, 300, 90, 100, ?)`,
      [t.kit.org.id, s.scope.runId, key, t.kit.clock.now()],
    );
    const r = await s.use('check_draft', {
      base: { blueprintId: STORE },
      ops: [{ op: 'image', slot: 'logo', asset: { name: 'image1.png' } }],
    });
    expect(parsed(r.content).ok, r.content).toBe(true);
    const stored = await t.draftOf(s.scope);
    expect(stored?.assets).toBeUndefined();
    const row = await first<{ draft: string }>(
      t.kit.env.DB,
      'SELECT draft FROM ai_runs WHERE id = ?',
      [s.scope.runId],
    );
    expect(row?.draft.length).toBeLessThan(1000);
    expect((await s.use('set_test_input', { inputJson: JSON.stringify(SAMPLE) })).isError).toBe(
      false,
    );
  });

  it('rejects an image name that is not on the run or the template', async () => {
    const s = await t.start();
    const r = await s.use('check_draft', {
      base: { blueprintId: STORE },
      ops: [{ op: 'image', slot: 'logo', asset: { name: 'missing.png' } }],
    });
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/missing\.png/);
  });

  it('refuses a style the plan blocks', async () => {
    await run(
      t.kit.env.DB,
      'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [t.kit.org.id, 'templates.stylesBlocked', '["boardingPass"]', t.kit.clock.now()],
    );
    const s = await t.start();
    const r = await s.use('check_draft', {
      base: { blueprintId: STORE },
      ops: [{ op: 'style', style: 'boardingPass' }],
    });
    expect(r.isError).toBe(true);
    expect(r.content).toContain('FEATURE_NOT_INCLUDED');
    expect(await t.draftOf(s.scope)).toBeNull();
    await run(
      t.kit.env.DB,
      "DELETE FROM org_entitlement_overrides WHERE key = 'templates.stylesBlocked'",
      [],
    );
  });

  it('refuses a blueprint whose own style the plan blocks', async () => {
    const all = '["generic","storeCard","coupon","eventTicket","boardingPass"]';
    await run(
      t.kit.env.DB,
      'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [t.kit.org.id, 'templates.stylesBlocked', all, t.kit.clock.now()],
    );
    const s = await t.start();
    const r = await s.use('check_draft', { base: { blueprintId: STORE }, ops: [] });
    await run(
      t.kit.env.DB,
      "DELETE FROM org_entitlement_overrides WHERE key = 'templates.stylesBlocked'",
      [],
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain('FEATURE_NOT_INCLUDED');
    expect(await t.draftOf(s.scope)).toBeNull();
  });

  it("cannot reach another org's template as a base", async () => {
    const made = await t.kit.post(`/${STORE}/use`, { orgId: t.kit.org.id, name: 'Theirs' });
    const body = (await made.json()) as { id: string; versions: { version: string }[] };
    const s = await t.start({ orgId: t.kit.other.id });
    const r = await s.use('check_draft', {
      base: { templateId: body.id, version: body.versions[0]?.version ?? '' },
      ops: [],
    });
    expect(r.isError).toBe(true);
    expect(r.content).toContain('TEMPLATE_NOT_FOUND');
  });
});

describe('set_test_input', () => {
  it('needs a draft first', async () => {
    const r = await (await t.start()).use('set_test_input', { inputJson: JSON.stringify(SAMPLE) });
    expect(r).toMatchObject({ isError: true });
    expect(r.content).toContain('NO_DRAFT');
  });

  it('validates against the input schema and stores the input', async () => {
    const s = await t.start({ draft: { base: { blueprintId: STORE }, ops: [sample] } });
    const bad = await s.use('set_test_input', { inputJson: JSON.stringify({ holder: 'Ada' }) });
    expect(bad.content).toContain('INPUT_INVALID');
    const ok = await s.use('set_test_input', { inputJson: JSON.stringify(SAMPLE) });
    expect(ok.isError).toBe(false);
    expect((await t.draftOf(s.scope))?.testInput).toEqual(SAMPLE);
    const notJson = await s.use('set_test_input', { inputJson: '{nope' });
    expect(notJson.content).toContain('INPUT_JSON');
  });
});

describe('finish and the principal', () => {
  it('finish returns its input and ends the run', async () => {
    const r = await (await t.start()).use('finish', { outcome: 'created', summary: 'Done.' });
    expect(r.finish).toEqual({ outcome: 'created', summary: 'Done.' });
    expect(r.isError).toBe(false);
  });

  it('a question needs its text', async () => {
    const r = await (await t.start()).use('finish', { outcome: 'question', summary: 'Hm.' });
    expect(r.isError).toBe(true);
  });

  it('an unknown tool is an error result', async () => {
    expect((await (await t.start()).use('delete_everything', {})).isError).toBe(true);
  });

  it('refuses a principal demoted mid-run', async () => {
    const s = await t.start();
    expect((await s.use('get_blueprint', { id: STORE })).isError).toBe(false);
    await run(t.kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
      t.kit.clock.now(),
      s.userId,
    ]);
    await expect(s.use('get_blueprint', { id: STORE })).rejects.toMatchObject({ status: 403 });
  });
});
