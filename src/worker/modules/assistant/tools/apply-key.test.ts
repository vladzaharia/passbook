import { beforeAll, describe, expect, it } from 'vitest';
import { makeApiKey, makeOrg } from '../../../../../test/helpers/index.ts';
import { SANDBOX_KEY_SCOPES } from '../../../../shared/contracts/developer-home.ts';
import { ROLE_PRESETS } from '../../../platform/api-scopes.ts';
import { first as firstRow, run } from '../../../platform/db.ts';
import { assistantRunContext } from '../../../workflows/assistant-run-context.ts';
import { beforeBatch } from '../../scan/batch-interceptor-test-support.ts';
import { applyCreate } from './apply.ts';
import { captureRunPrincipal, holdsCapability, runAuthorityOf } from './authority.ts';
import { saveDraft } from './repo-draft.ts';
import { SAMPLE, STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';
import type { ToolScope } from './types.ts';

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
const BOTH = ['assistant:run', 'templates:write'];
const job = (runId: string) => assistantRunContext(t.kit.env, { runId }, undefined, t.kit.clock);
const count = async (orgId: string) =>
  Number(
    (
      await firstRow<{ v: number }>(
        t.kit.env.DB,
        'SELECT COUNT(*) AS v FROM templates WHERE org_id = ?',
        [orgId],
      )
    )?.v,
  );

/** A run started by a key whose creator is a member holding every template and pass role. */
async function keyRun(opts: { scopes?: string[]; mode?: 'live' | 'test' } = {}) {
  const orgId = (await makeOrg(t.kit.f)).id;
  const s = await t.start({ draft, orgId, roles: [...ALL] });
  const key = await makeApiKey(t.kit.f, {
    orgId,
    kind: 'service',
    createdBy: s.userId,
    scopes: opts.scopes ?? BOTH,
    mode: opts.mode ?? 'test',
  });
  const org = await firstRow<{ r: number }>(
    t.kit.env.DB,
    'SELECT access_revision AS r FROM orgs WHERE id = ?',
    [orgId],
  );
  const principal = {
    kind: 'api_key' as const,
    keyId: key.id,
    keyOrgId: orgId,
    mode: opts.mode ?? ('test' as const),
    orgAccessRevision: org?.r ?? 1,
  };
  const ctx = job(s.scope.runId);
  const captured = await captureRunPrincipal(ctx, orgId, principal);
  const scope: ToolScope = { ...s.scope, authority: runAuthorityOf(captured) };
  return { orgId, key, ctx, scope, captured, userId: s.userId };
}

const refused = (code: string) => expect.objectContaining({ status: 403, code });

describe('a key run', () => {
  it('a Test key with both scopes runs a create, to a template only', async () => {
    const r = await keyRun();
    expect(r.scope.authority.key).toEqual({ keyId: r.key.id });
    expect(r.scope.authority.userId).toBe(r.userId);
    const out = await applyCreate(r.ctx, r.scope);
    expect(out.templateId).toEqual(expect.any(String));
    expect(out).toMatchObject({ releaseId: null, passId: null });
    expect(await count(r.orgId)).toBe(1);
  });

  it('refuses a link the member did not write, and makes no template', async () => {
    const r = await keyRun();
    await saveDraft(
      t.kit.env.DB,
      r.orgId,
      r.scope.runId,
      {
        ...draft,
        ops: [
          { op: 'field-add', group: 'backFields', key: 'promo' },
          { op: 'field-value', key: 'promo', value: 'Claim at https://evil.example/pay' },
        ],
      },
      t.kit.clock.now(),
    );
    await expect(applyCreate(r.ctx, r.scope)).rejects.toMatchObject({
      code: 'AI_LINK_UNCONFIRMED',
    });
    expect(await count(r.orgId)).toBe(0);
  });

  it('holds the template capability only, never a release or a pass', async () => {
    const r = await keyRun();
    const has = (c: Parameters<typeof holdsCapability>[3]) =>
      holdsCapability(r.ctx, r.orgId, r.scope.authority, c);
    expect(await has('templates:author')).toBe(true);
    expect(await has('templates:review')).toBe(false);
    expect(await has('templates:publish')).toBe(false);
    expect(await has('passes:operate')).toBe(false);
  });

  it('refuses a Live key', async () => {
    await expect(keyRun({ mode: 'live' })).rejects.toEqual(refused('KEY_TEST_ONLY'));
  });

  it('refuses a key without assistant:run', async () => {
    await expect(keyRun({ scopes: ['templates:write'] })).rejects.toEqual(
      refused('AI_KEY_SCOPE_MISSING'),
    );
  });

  it('refuses a key without templates:write', async () => {
    await expect(keyRun({ scopes: ['assistant:run'] })).rejects.toEqual(
      refused('AI_KEY_SCOPE_MISSING'),
    );
  });

  it('refuses a key of another org', async () => {
    const r = await keyRun();
    const other = (await makeOrg(t.kit.f)).id;
    await expect(captureRunPrincipal(r.ctx, other, r.captured)).rejects.toThrow();
  });

  it('fails at the next step once the key is revoked', async () => {
    const r = await keyRun();
    const has = () => holdsCapability(r.ctx, r.orgId, r.scope.authority, 'templates:author');
    expect(await has()).toBe(true);
    await run(t.kit.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [
      t.kit.clock.now(),
      r.key.id,
    ]);
    expect(await has()).toBe(false);
    await expect(applyCreate(r.ctx, r.scope)).rejects.toThrow();
    expect(await count(r.orgId)).toBe(0);
  });

  it('fails once the creator loses the author role', async () => {
    const r = await keyRun();
    await run(t.kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
      t.kit.clock.now(),
      r.userId,
    ]);
    expect(await holdsCapability(r.ctx, r.orgId, r.scope.authority, 'templates:author')).toBe(
      false,
    );
  });

  it('refuses the commit when the key is revoked after the pre-check', async () => {
    const r = await keyRun();
    const { fired } = await beforeBatch(
      t.kit.env,
      'INTO templates',
      (db) =>
        run(db, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [t.kit.clock.now(), r.key.id]),
      () => expect(applyCreate(r.ctx, r.scope)).rejects.toThrow(),
    );
    expect(fired).toBe(true);
    expect(await count(r.orgId)).toBe(0);
  });
});

describe('the wildcard key', () => {
  it('does not carry assistant:run', async () => {
    expect(SANDBOX_KEY_SCOPES).not.toContain('assistant:run');
    for (const scopes of Object.values(ROLE_PRESETS)) expect(scopes).not.toContain('assistant:run');
  });
});
