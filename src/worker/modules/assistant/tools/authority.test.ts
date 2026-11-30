import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../../platform/db.ts';
import type { ReissuePrincipal } from '../../passes/repo-bulk-principal.ts';
import { holdsCapability, requireCapability, runAuthorityOf } from './authority.ts';
import { proveRunAuthority } from './index.ts';
import { STORE, type ToolKit, toolKit } from './tools-test-fixtures.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

const sample = { op: 'sample-set', sample: { holder: 'Ada', cardNumber: '0001' } };

describe('a template author who is not an org admin', () => {
  it('reads a blueprint and an own template, and checks a draft', async () => {
    const s = await t.start({ roles: ['template_author'] });
    expect((await s.use('get_blueprint', { id: STORE })).isError).toBe(false);
    const made = await t.kit.post(`/${STORE}/use`, { orgId: s.scope.orgId, name: 'Authored' });
    const { id } = (await made.json()) as { id: string };
    expect((await s.use('get_template', { id })).isError).toBe(false);
    const checked = await s.use('check_draft', { base: { blueprintId: STORE }, ops: [sample] });
    expect(checked.isError).toBe(false);
    expect(JSON.parse(checked.content).ok).toBe(true);
    expect(await holdsCapability(t.ctx, s.scope.orgId, s.scope.authority, 'passes:operate')).toBe(
      false,
    );
  });

  it('checks a draft whose base is an own template', async () => {
    const s = await t.start({ roles: ['template_author'] });
    const made = await t.kit.post(`/${STORE}/use`, { orgId: s.scope.orgId, name: 'Base' });
    const body = (await made.json()) as { id: string; versions: { version: string }[] };
    const r = await s.use('check_draft', {
      base: { templateId: body.id, version: body.versions[0]?.version ?? '' },
      ops: [sample],
    });
    expect(r.isError).toBe(false);
  });
});

describe('the run authority is proved afresh', () => {
  it('fails at the next step when the membership is removed mid-run', async () => {
    const s = await t.start({ roles: ['template_author'] });
    expect((await s.use('get_blueprint', { id: STORE })).isError).toBe(false);
    await run(t.kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [
      t.kit.clock.now(),
      s.membershipId,
    ]);
    await expect(s.use('get_blueprint', { id: STORE })).rejects.toMatchObject({
      status: 403,
      code: 'AI_PRINCIPAL_REVOKED',
    });
  });

  it('does not start for a member whose roles lack the capability', async () => {
    const s = await t.start({ roles: ['read_only'] });
    await expect(s.use('get_blueprint', { id: STORE })).rejects.toMatchObject({ status: 403 });
  });

  it('fails when the org access revision moves', async () => {
    const s = await t.start({ roles: ['template_author'] });
    await run(t.kit.env.DB, 'UPDATE orgs SET access_revision = access_revision + 1 WHERE id = ?', [
      s.scope.orgId,
    ]);
    await expect(proveRunAuthority(t.ctx, s.scope)).rejects.toMatchObject({ status: 403 });
  });

  it('fails when the user access revision moves', async () => {
    const s = await t.start({ roles: ['template_author'] });
    await run(t.kit.env.DB, 'UPDATE users SET access_revision = access_revision + 1 WHERE id = ?', [
      s.userId,
    ]);
    await expect(s.use('get_blueprint', { id: STORE })).rejects.toMatchObject({ status: 403 });
  });

  it('proves passes:operate separately, for the Test pass', async () => {
    const s = await t.start({ roles: ['org_admin'] });
    await requireCapability(t.ctx, s.scope.orgId, s.scope.authority, 'passes:operate');
    const op = await t.start({ roles: ['pass_operator'] });
    await expect(proveRunAuthority(t.ctx, op.scope)).rejects.toMatchObject({ status: 403 });
    await requireCapability(t.ctx, op.scope.orgId, op.scope.authority, 'passes:operate');
  });
});

describe('reads', () => {
  it("answers not found for another org's template", async () => {
    const made = await t.kit.post(`/${STORE}/use`, { orgId: t.kit.org.id, name: 'Foreign' });
    const { id } = (await made.json()) as { id: string };
    const s = await t.start({ orgId: t.kit.other.id, roles: ['template_author'] });
    const r = await s.use('get_template', { id });
    expect(r.isError).toBe(true);
    expect(r.content).toContain('TEMPLATE_NOT_FOUND');
    const row = await first<{ n: number }>(
      t.kit.env.DB,
      'SELECT COUNT(*) AS n FROM templates WHERE id = ? AND org_id = ?',
      [id, t.kit.org.id],
    );
    expect(row?.n).toBe(1);
  });
});

describe('principals that cannot run', () => {
  const base = { orgAccessRevision: 1 };
  it('refuses a platform principal', () => {
    const p: ReissuePrincipal = { kind: 'platform', userId: 'u', userAccessRevision: 0 };
    expect(() => runAuthorityOf(p)).toThrowError(
      expect.objectContaining({ status: 403, code: 'AI_PRINCIPAL_UNSUPPORTED' }),
    );
  });

  it('refuses a key principal with no captured creator', () => {
    const p: ReissuePrincipal = {
      kind: 'api_key',
      keyId: 'k',
      keyOrgId: null,
      mode: 'test',
      ...base,
    };
    expect(() => runAuthorityOf(p)).toThrowError(
      expect.objectContaining({ status: 403, code: 'AI_PRINCIPAL_UNSUPPORTED' }),
    );
  });

  it('refuses a Live key principal', () => {
    const p: ReissuePrincipal = {
      kind: 'api_key',
      keyId: 'k',
      keyOrgId: 'o',
      mode: 'live',
      ...base,
    };
    expect(() => runAuthorityOf(p)).toThrowError(
      expect.objectContaining({ status: 403, code: 'KEY_TEST_ONLY' }),
    );
  });

  it('captures a membership as a deferred Test authority, never a session', () => {
    const a = runAuthorityOf({
      kind: 'membership',
      membershipId: 'm',
      userId: 'u',
      userAccessRevision: 2,
      orgAccessRevision: 3,
    });
    expect(a).toEqual({
      kind: 'deferred',
      membershipId: 'm',
      userId: 'u',
      userAccessRevision: 2,
      orgAccessRevision: 3,
      capability: 'templates:author',
      mode: 'test',
    });
  });
});
