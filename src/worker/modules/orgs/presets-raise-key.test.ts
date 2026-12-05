import { describe, expect, it } from 'vitest';
import { makeApiKey, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { OrgEntitlementsDto } from '../../../shared/contracts/entitlement-admin.ts';
import type { EntitlementPresetDto } from '../../../shared/contracts/entitlement-presets.ts';
import { all, first } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { type ApplyKit, applyKit } from '../channels/apply-test-fixtures.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setPreset } from './presets-service.ts';

const json = { 'content-type': 'application/json' };
const PRESETS = '/platform/entitlement-presets';

const presetOf = async (t: ApplyKit, preset: string): Promise<EntitlementPresetDto> =>
  (
    (await (await t.kit.api(PRESETS, { headers: t.kit.auth.admin() })).json()) as {
      presets: EntitlementPresetDto[];
    }
  ).presets.find((p) => p.preset === preset) as EntitlementPresetDto;
const put = (t: ApplyKit, body: unknown, headers: Record<string, string>) =>
  t.kit.api(PRESETS, {
    method: 'PUT',
    headers: { ...headers, ...json },
    body: JSON.stringify(body),
  });
const keyHeaders = async (t: ApplyKit) => {
  const key = await makeApiKey(t.kit.fx, {
    orgId: null,
    kind: 'platform',
    scopes: ['platform:orgs'],
    expiresAt: t.kit.clock.now() + 30 * 86_400_000,
    ipAllow: ['198.51.100.0/24'],
  });
  return { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
};
const code = async (res: Response) => ((await res.json()) as { code: string }).code;

async function orgOn(t: ApplyKit, preset: string): Promise<string> {
  const org = await makeOrg(t.kit.fx);
  const path = `/platform/orgs/${org.id}/entitlements`;
  const read = (await (
    await t.kit.api(path, { headers: t.kit.auth.admin() })
  ).json()) as OrgEntitlementsDto;
  const res = await t.kit.api(path, {
    method: 'PUT',
    headers: { ...t.kit.auth.admin(), ...json },
    body: JSON.stringify({ preset, expectedRevision: read.revision, overrides: {} }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return org.id;
}

/** Everything a refused call must leave alone. */
const state = async (t: ApplyKit, preset: string, orgId?: string) => ({
  preset: await presetOf(t, preset),
  org: orgId
    ? await first(t.kit.env.DB, 'SELECT * FROM org_entitlements WHERE org_id = ?', [orgId])
    : null,
  audits: (await all(t.kit.env.DB, 'SELECT id FROM audit_log', [])).length,
});

describe('PUT /platform/entitlement-presets: a key never raises a gate', () => {
  it('refuses a raise that reaches an org and writes nothing', async () => {
    const t = await applyKit(1);
    const org = await orgOn(t, 'trial');
    const trial = await presetOf(t, 'trial');
    const before = await state(t, 'trial', org);
    const res = await put(
      t,
      {
        preset: 'trial',
        expectedRevision: trial.revision,
        values: { members: (trial.values.members as number) + 1 },
      },
      await keyHeaders(t),
    );
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('PRESET_RAISE_SESSION_ONLY');
    expect(await state(t, 'trial', org)).toEqual(before);
  });

  it('lets a key lower a limit', async () => {
    const t = await applyKit(1);
    await orgOn(t, 'trial');
    const trial = await presetOf(t, 'trial');
    const res = await put(
      t,
      {
        preset: 'trial',
        expectedRevision: trial.revision,
        values: { members: (trial.values.members as number) - 1 },
      },
      await keyHeaders(t),
    );
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('lets a key raise a preset no org is on', async () => {
    const t = await applyKit(1);
    const empty = (
      (await (await t.kit.api(PRESETS, { headers: t.kit.auth.admin() })).json()) as {
        presets: EntitlementPresetDto[];
      }
    ).presets.find((p) => p.orgCount === 0) as EntitlementPresetDto;
    const res = await put(
      t,
      {
        preset: empty.preset,
        expectedRevision: empty.revision,
        values: { members: (empty.values.members as number) + 1 },
      },
      await keyHeaders(t),
    );
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('keeps the step-up for a stale session', async () => {
    const t = await applyKit(1);
    await orgOn(t, 'trial');
    const trial = await presetOf(t, 'trial');
    const body = {
      preset: 'trial',
      expectedRevision: trial.revision,
      values: { members: (trial.values.members as number) + 1 },
    };
    t.kit.clock.advance(700_000);
    const stale = await put(t, body, t.kit.auth.admin());
    expect(await code(stale)).toBe('STEP_UP_REQUIRED');
  });

  it('lets a fresh session raise', async () => {
    const t = await applyKit(1);
    await orgOn(t, 'trial');
    const trial = await presetOf(t, 'trial');
    const res = await put(
      t,
      {
        preset: 'trial',
        expectedRevision: trial.revision,
        values: { members: (trial.values.members as number) + 1 },
      },
      t.kit.auth.admin(),
    );
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('refuses a key that continues a raise a session started', async () => {
    const t = await applyKit(1);
    await orgOn(t, 'trial');
    await orgOn(t, 'trial');
    const trial = await presetOf(t, 'trial');
    const user = await makeUser(t.kit.fx);
    const s = await makeSession(t.kit.fx, { userId: user.id, roles: ['admin', 'user'] });
    const session = await createSessionStore(t.kit.env, t.kit.clock).resolve(s.cookieValue);
    if (!session) throw new Error('Session fixture missing');
    const started = await setPreset(
      jobCtxOf(t.kit),
      { type: 'user', id: user.id },
      { userId: user.id, sessionId: session.sessionId },
      {
        preset: 'trial',
        expectedRevision: trial.revision,
        values: { members: (trial.values.members as number) + 1 },
      },
      1,
    );
    expect(started.preset.pendingOrgs).toBeGreaterThan(0);
    const before = await state(t, 'trial');
    const res = await put(
      t,
      { preset: 'trial', expectedRevision: trial.revision + 1, values: {} },
      await keyHeaders(t),
    );
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('PRESET_RAISE_SESSION_ONLY');
    expect(await state(t, 'trial')).toEqual(before);
  });

  it('refuses a mixed edit that lowers one limit and raises another', async () => {
    const t = await applyKit(1);
    const org = await orgOn(t, 'trial');
    const trial = await presetOf(t, 'trial');
    const before = await state(t, 'trial', org);
    const res = await put(
      t,
      {
        preset: 'trial',
        expectedRevision: trial.revision,
        values: {
          members: (trial.values.members as number) - 1,
          'members.developers': (trial.values['members.developers'] as number) + 1,
        },
      },
      await keyHeaders(t),
    );
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('PRESET_RAISE_SESSION_ONLY');
    expect(await state(t, 'trial', org)).toEqual(before);
  });

  describe('after a session lowered a limit with orgs still waiting', () => {
    async function lowered() {
      const t = await applyKit(1);
      await orgOn(t, 'starter');
      await orgOn(t, 'starter');
      const trial = await presetOf(t, 'starter');
      const user = await makeUser(t.kit.fx);
      const s = await makeSession(t.kit.fx, { userId: user.id, roles: ['admin', 'user'] });
      const session = await createSessionStore(t.kit.env, t.kit.clock).resolve(s.cookieValue);
      if (!session) throw new Error('Session fixture missing');
      const started = await setPreset(
        jobCtxOf(t.kit),
        { type: 'user', id: user.id },
        { userId: user.id, sessionId: session.sessionId },
        {
          preset: 'starter',
          expectedRevision: trial.revision,
          values: { members: (trial.values.members as number) - 1 },
        },
        1,
      );
      expect(started.preset.pendingOrgs).toBeGreaterThan(0);
      return { t, revision: trial.revision + 1 };
    }

    it('lets a key carry the lowering on', async () => {
      const { t, revision } = await lowered();
      const res = await put(
        t,
        { preset: 'starter', expectedRevision: revision, values: {} },
        await keyHeaders(t),
      );
      expect(res.status, await res.clone().text()).toBe(200);
    });

    it('refuses a key when the recorded before is missing', async () => {
      const { t, revision } = await lowered();
      await t.kit.env.DB.prepare(
        "UPDATE entitlement_preset_meta SET previous_values = NULL WHERE preset = 'starter'",
      ).run();
      const res = await put(
        t,
        { preset: 'starter', expectedRevision: revision, values: {} },
        await keyHeaders(t),
      );
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('PRESET_RAISE_SESSION_ONLY');
    });
  });
});
