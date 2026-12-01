import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { all, first, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { KIOSK_PRESETS } from './presets.ts';
import { insertTemplate } from './refs-test-fixtures.ts';

const fx = scanningSessionsFixture();
const preset = KIOSK_PRESETS[0];
beforeAll(fx.setup);

const plan = (p: string) =>
  run(fx.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [p, fx.kit.org.id]);
const body = (over: Record<string, unknown> = {}) => ({
  deviceRole: 'kiosk',
  name: `Door ${crypto.randomUUID().slice(0, 6)}`,
  kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id, ...over },
});
const session = async () => {
  const res = await fx.call('POST', '/scanning-sessions', {
    orgId: fx.kit.org.id,
    name: `S${crypto.randomUUID().slice(0, 6)}`,
    timeZone: 'UTC',
  });
  return ((await res.json()) as { id: string }).id;
};
const kiosk = async (sid: string, over: Record<string, unknown> = {}) => {
  const res = await fx.call('POST', `/scanning-sessions/${sid}/devices`, body(over));
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
};

describe('kiosk edit rules', () => {
  it('refuses layout, overrides and staff fields next to kiosk settings', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s);
    for (const extra of [{ surface: 'operator' }, { overrides: {} }, { ownership: 'shared' }]) {
      const res = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
        kiosk: { direction: 'in' },
        ...extra,
      });
      await expectProblem(res, 422, 'KIOSK_FIELDS_UNAVAILABLE');
    }
  });

  it('after a downgrade: pause stays, resume, reload, rename and edits are gated', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s);
    const base = `/scanning-sessions/${s}/devices/${id}`;
    await plan('starter');
    const pause = await fx.call('POST', `${base}/pause`, {});
    expect(pause.status, await pause.clone().text()).toBe(200);
    for (const [method, path, data] of [
      ['POST', `${base}/resume`, {}],
      ['POST', `${base}/reload`, {}],
      ['PATCH', base, { name: 'Renamed' }],
      ['PATCH', base, { kiosk: { direction: 'in' } }],
    ] as const)
      await expectProblem(await fx.call(method, path, data), 403, 'FEATURE_NOT_INCLUDED');
    await plan('business');
    const renamed = await fx.call('PATCH', base, { name: 'Renamed' });
    expect(renamed.status, await renamed.clone().text()).toBe(200);
  });

  it('refuses a signature retention longer than the pass retention', async () => {
    await plan('business');
    await run(
      fx.kit.env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, 'retention.visitorsDays', '30', 1)",
      [`org:${fx.kit.org.id}`],
    );
    const { clearSettingsCache } = await import('../settings/service.ts');
    clearSettingsCache(fx.kit.env.DB);
    const s = await session();
    const res = await fx.call(
      'POST',
      `/scanning-sessions/${s}/devices`,
      body({ signatureRetentionDays: 3650 }),
    );
    await expectProblem(res, 422, 'KIOSK_SIGNATURE_RETENTION');
    expect(JSON.stringify(await res.json())).toContain('signatureRetentionDays');
    await kiosk(s, { signatureRetentionDays: 7 });
  });

  it('takes IPv6 and refuses an unreadable entry among empty ones', async () => {
    await plan('business');
    const s = await session();
    await kiosk(s, { network: { cidrs: ['2001:db8:1:2::/64'] } });
    await kiosk(s, { network: { cidrs: [] } });
    const res = await fx.call(
      'POST',
      `/scanning-sessions/${s}/devices`,
      body({ network: { cidrs: ['2001:db8::1/64'] } }),
    );
    await expectProblem(res, 422, 'KIOSK_CIDR_INVALID');
  });

  it('refuses walk-in below the plan when added by an edit', async () => {
    await plan('standard');
    const s = await session();
    const id = await kiosk(s);
    const tpl = await insertTemplate(fx.kit.env.DB, fx.kit.org.id);
    const res = await fx.call('PATCH', `/scanning-sessions/${s}/devices/${id}`, {
      kiosk: {
        entries: { ...preset?.settings.entries, walkIn: true },
        walkIn: {
          templateId: tpl,
          fields: [
            { key: 'firstName', required: true },
            { key: 'email', required: true },
          ],
          agreementIds: [],
          emailHost: false,
          handoff: 'qr',
        },
      },
    });
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    await plan('business');
  });

  it('refuses a non-kiosk create with a bad Staff field as 422, not 500', async () => {
    const s = await session();
    const res = await fx.call('POST', `/scanning-sessions/${s}/devices`, {
      deviceRole: 'customer',
      name: 'Screen X',
      ownership: 'personal',
    });
    expect(res.status, await res.clone().text()).toBe(422);
  });
});

describe('kiosk status rows and the schema', () => {
  it('cannot move a status row to another org or mode', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s);
    await run(
      fx.kit.env.DB,
      `INSERT INTO scan_kiosk_status (scanner_id, org_id, mode, screen, camera, at)
       VALUES (?, ?, 'live', 'home', 'unknown', 1)`,
      [id, fx.kit.org.id],
    );
    await expect(
      run(fx.kit.env.DB, "UPDATE scan_kiosk_status SET mode = 'test' WHERE scanner_id = ?", [id]),
    ).rejects.toThrow(/kiosk_status_tenant/);
    await expect(
      run(fx.kit.env.DB, "UPDATE scan_kiosk_status SET org_id = 'other' WHERE scanner_id = ?", [
        id,
      ]),
    ).rejects.toThrow();
    expect(
      await first(fx.kit.env.DB, "SELECT 1 AS x FROM sqlite_master WHERE name = 'scans_kiosk_via'"),
    ).not.toBeNull();
    expect(all).toBeDefined();
  });
});

describe('who may control a kiosk', () => {
  it('a member without scanning:manage gets 403, a write key cannot read the status', async () => {
    await plan('business');
    const s = await session();
    const id = await kiosk(s);
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const write = fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scanning:write'] });
    const status = await fx.call(
      'GET',
      `/scanning-sessions/${s}/devices/${id}/kiosk-status`,
      undefined,
      write,
    );
    expect([401, 403]).toContain(status.status);
    const member = fx.fake.session({ userId: 'viewer-1', roles: ['user'] });
    const res = await fx.call('POST', `/scanning-sessions/${s}/devices/${id}/pause`, {}, member);
    expect([403, 404]).toContain(res.status);
  });
});
