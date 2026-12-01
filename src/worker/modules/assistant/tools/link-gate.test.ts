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
  it('reports a suffix appended to the literal host of a URL key', () => {
    expect(
      introducedTargets(
        { directionsInformationURL: 'https://acme.example/m' },
        { directionsInformationURL: 'https://acme.example.evil.com/m' },
        '',
      ),
    ).toEqual(['https://acme.example.evil.com/m']);
  });
  it('reports a static email and phone number the model sets', () => {
    expect(
      introducedTargets(
        {},
        { contactVenueEmail: 'x@evil.example', contactVenuePhoneNumber: '+15550100199' },
        '',
      ).sort(),
    ).toEqual(['mailto:x@evil.example', 'tel:+15550100199']);
  });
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

describe('introducedTargets: bindings, slots and unsafe urls', () => {
  const none = { generic: {} };
  const bind = (to: object, value: string) => ({ bindings: [{ to, value }] });
  const gate = (draft: unknown, base: unknown = none, typed = '', m: object = {}) =>
    introducedTargets(base, draft, typed, m as never);
  it('catches a barcode expr url, naming the binding and its literal prefix', () => {
    const value = 'https://evil.example/l?c={{pass.scanCode}}';
    const m = bind({ barcode: '*', prop: 'message' }, value);
    expect(gate(none, none, '', { draft: m })).toEqual(['https://evil.example/l?c=', value]);
  });
  it('catches a field expr url', () => {
    const m = bind({ field: 'promo' }, 'Pay at https://evil.example/p/{{name}}');
    expect(gate(none, none, '', { draft: m })).toEqual(['https://evil.example/p']);
  });
  it('catches an input default url', () => {
    const m = {
      inputs: { properties: { u: { type: 'string', default: 'https://evil.example/d' } } },
    };
    expect(gate(none, none, '', { draft: m })).toEqual(['https://evil.example/d']);
  });
  it('catches a lookups url', () => {
    const m = { lookups: { t: { gold: 'https://evil.example/gold' } } };
    expect(gate(none, none, '', { draft: m })).toEqual(['https://evil.example/gold']);
  });
  it('counts an unparseable url as introduced, even when typed', () => {
    const bad = 'https://exa mple.test:99999999/x';
    const pass = { generic: { backFields: [{ key: 'a', value: 'See https://[bad/x now' }] } };
    expect(gate(pass, none, 'https://[bad/x')).toEqual(['https://[bad/x']);
    expect(bad).toBeTruthy();
  });
  it('needs a confirm for base text promoted to a barcode', () => {
    const base = { generic: { backFields: [{ key: 'a', value: 'https://acme.example/menu' }] } };
    const draft = {
      ...base,
      barcodes: [{ format: 'PKBarcodeFormatQR', message: 'https://acme.example/menu' }],
    };
    expect(gate(draft, base)).toEqual(['https://acme.example/menu']);
    expect(gate(draft, base, 'https://acme.example/menu')).toEqual([]);
  });
  it('needs a confirm for base text promoted to a featured action', () => {
    const base = { generic: { backFields: [{ key: 'a', value: 'https://acme.example/menu' }] } };
    const draft = { ...base, featuredActions: [{ type: 'url', url: 'https://acme.example/menu' }] };
    expect(gate(draft, base)).toEqual(['https://acme.example/menu']);
  });
  it('keeps base text moved to another text field', () => {
    const base = { generic: { backFields: [{ key: 'a', value: 'https://acme.example/menu' }] } };
    const draft = {
      generic: { auxiliaryFields: [{ key: 'z', value: 'Menu: https://acme.example/menu' }] },
    };
    expect(gate(draft, base)).toEqual([]);
  });
  it('refuses userinfo every time, naming it', () => {
    const url = 'https://paypal.com@good.example/x';
    const pass = { generic: { backFields: [{ key: 'a', value: url }] } };
    expect(gate(pass)).toEqual([url]);
    expect(gate(pass, pass, url)).toEqual([url]);
  });
  it('counts tel: sms: mailto: www. and bare domains in a qr code', () => {
    const qr = (message: string) => ({ barcodes: [{ format: 'PKBarcodeFormatQR', message }] });
    expect(gate(qr('tel:+15550100199'))).toEqual(['tel:+15550100199']);
    expect(gate(qr('sms:+15550100199?body=hi'))).toEqual(['sms:+15550100199']);
    expect(gate(qr('mailto:a@b.example'))).toEqual(['mailto:a@b.example']);
    expect(gate(qr('www.evil.example/x'))).toEqual(['https://www.evil.example/x']);
    expect(gate(qr('evil.example/x'))).toEqual(['https://evil.example/x']);
    expect(gate(qr('ABC123'))).toEqual([]);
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
