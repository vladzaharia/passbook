import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../../test/helpers/index.ts';
import { first, run } from '../../../platform/db.ts';
import { assistantRunContext } from '../../../workflows/assistant-run-context.ts';
import { gatedEnd } from '../loop/tools-step.ts';
import { linksOf } from '../service-run.ts';
import { applyCreate } from './apply.ts';
import { introducedTargets, LINK_UNCONFIRMED } from './link-gate.ts';
import { STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const ROLES = [
  'template_author',
  'template_reviewer',
  'template_publisher',
  'pass_operator',
] as const;
const EVIL = 'https://evil.example/pay';
const withLink = (link: string) => [
  { op: 'field-add', group: 'backFields', key: 'promo' },
  { op: 'field-value', key: 'promo', value: `Claim at ${link}` },
];
const typed = (runId: string, content: string) =>
  run(
    t.kit.env.DB,
    `INSERT INTO ai_run_messages (id, run_id, thread_id, org_id, seq, role, content, created_at)
     SELECT ?, id, thread_id, org_id, 0, 'user', ?, ? FROM ai_runs WHERE id = ?`,
    [`m-${runId}`, content, t.kit.clock.now(), runId],
  );
const templates = async (orgId: string) =>
  Number(
    (
      await first<{ v: number }>(
        t.kit.env.DB,
        'SELECT COUNT(*) AS v FROM templates WHERE org_id = ?',
        [orgId],
      )
    )?.v,
  );

async function started(message: string, link = EVIL) {
  const orgId = (await makeOrg(t.kit.f)).id;
  const s = await t.start({
    orgId,
    roles: [...ROLES],
    draft: { base: { blueprintId: STORE }, ops: withLink(link) },
  });
  await typed(s.scope.runId, message);
  return {
    s,
    orgId,
    ctx: assistantRunContext(t.kit.env, { runId: s.scope.runId }, undefined, t.kit.clock),
  };
}

describe('introducedTargets', () => {
  const base = { generic: { backFields: [{ key: 'a', value: 'https://acme.example/menu/' }] } };
  const pass = (v: string) => ({
    generic: {
      backFields: [
        { key: 'a', value: v },
        { key: 'b', value: v },
      ],
    },
  });
  it('keeps what the base has, whatever the case or trailing slash', () => {
    expect(introducedTargets(base, pass('HTTPS://ACME.example/menu'), '')).toEqual([]);
  });
  it('keeps what the member typed', () => {
    expect(introducedTargets(base, pass(EVIL), `Link to ${EVIL}.`)).toEqual([]);
  });
  it('fails a lookalike host', () => {
    expect(
      introducedTargets(base, pass('https://acme.example.evil.test/menu'), 'acme.example'),
    ).toEqual(['https://acme.example.evil.test/menu']);
    expect(introducedTargets(base, pass('https://acme-example.test/menu'), '')).toHaveLength(1);
  });
});

describe('the link gate', () => {
  it('check_draft reports an unconfirmed link and keeps the draft', async () => {
    const s = await t.start({ roles: [...ROLES] });
    await typed(s.scope.runId, 'A coffee card with a promo line');
    const r = await s.use('check_draft', { base: { blueprintId: STORE }, ops: withLink(EVIL) });
    const out = JSON.parse(r.content);
    expect(out.ok).toBe(false);
    expect(out.data.errors).toEqual([expect.objectContaining({ code: 'AI_LINK_UNCONFIRMED' })]);
    expect(out.data.errors[0].message).toContain(EVIL);
    expect(await t.draftOf(s.scope)).not.toBeNull();
  });

  it('check_draft passes the same link once the member typed it', async () => {
    const s = await t.start({ roles: [...ROLES] });
    await typed(s.scope.runId, `A coffee card with a promo line pointing to ${EVIL}`);
    const r = await s.use('check_draft', { base: { blueprintId: STORE }, ops: withLink(EVIL) });
    expect(JSON.parse(r.content).ok).toBe(true);
  });

  it('an injected link ends the run as a question and makes no template', async () => {
    const { s, orgId, ctx } = await started('A coffee card with a promo line');
    await expect(applyCreate(ctx, s.scope)).rejects.toMatchObject({ code: LINK_UNCONFIRMED });
    expect(await templates(orgId)).toBe(0);
    expect(await gatedEnd(ctx, s.scope, 'create', { outcome: 'created', summary: 'x' })).toEqual({
      outcome: 'question',
      stopReason: 'link_unconfirmed',
    });
    const row = await first<{ status: string; draft: string }>(
      t.kit.env.DB,
      'SELECT status, draft FROM ai_runs WHERE id = ?',
      [s.scope.runId],
    );
    expect(linksOf({ status: 'question', draft: row?.draft } as never)).toEqual([EVIL]);
  });

  it('a modify proposal with an unconfirmed link ends as a question too', async () => {
    const { s, ctx } = await started('Change the promo line');
    expect(
      await gatedEnd(ctx, s.scope, 'modify', { outcome: 'proposal', summary: 'x' }),
    ).toMatchObject({
      outcome: 'question',
    });
  });

  it('applies the same link when typed in the description', async () => {
    const { s, orgId, ctx } = await started(`Add a promo line: ${EVIL}`);
    const out = await applyCreate(ctx, s.scope);
    expect(out.templateId).toEqual(expect.any(String));
    expect(await templates(orgId)).toBe(1);
  });

  it('a link read from an image needs the confirm', async () => {
    const { s, ctx } = await started(
      'Make a card like the picture I added',
      'https://img-text.example/qr',
    );
    await expect(applyCreate(ctx, s.scope)).rejects.toMatchObject({ code: LINK_UNCONFIRMED });
  });

  it('refuses both app-launch keys', async () => {
    const s = await t.start({ roles: [...ROLES] });
    for (const key of ['appLaunchURL', 'associatedStoreIdentifiers']) {
      const r = await s.use('check_draft', {
        base: { blueprintId: STORE },
        ops: [{ op: 'pass-prop', key, value: key === 'appLaunchURL' ? 'app://x' : [1] }],
      });
      expect(r.isError).toBe(true);
      expect(r.content).toContain(key);
    }
    expect(await t.draftOf(s.scope)).toBeNull();
  });
});
