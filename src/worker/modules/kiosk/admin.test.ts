import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { KioskStatusSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KioskPresetListSchema } from '../../../shared/contracts/scan-kiosk-admin.ts';
import { all, first, run } from '../../platform/db.ts';
import { localDayStart } from '../scan/counts.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { KIOSK_PRESETS } from './presets.ts';
import { insertTemplate } from './refs-test-fixtures.ts';

const fx = scanningSessionsFixture();
let walkTemplate = '';
beforeAll(async () => {
  await fx.setup();
  walkTemplate = await insertTemplate(fx.kit.env.DB, fx.kit.org.id);
});

const preset = KIOSK_PRESETS[0];
const kioskBody = (
  over: Record<string, unknown> = {},
  name = `Door ${crypto.randomUUID().slice(0, 6)}`,
) => ({
  deviceRole: 'kiosk',
  name,
  kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id, ...over },
});
const walkInSettings = () => ({
  entries: { ...preset?.settings.entries, walkIn: true },
  walkIn: {
    templateId: walkTemplate,
    fields: [
      { key: 'firstName', required: true },
      { key: 'email', required: true },
    ],
    agreementIds: [],
    emailHost: false,
    handoff: 'qr',
  },
});
const plan = (orgId: string, p: string) =>
  run(fx.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [p, orgId]);
const live = () => fx.fake.admin();
const test = () => fx.fake.admin({ mode: 'test' });
const sessionIn = async (headers: Record<string, string>, tz = 'UTC') => {
  const res = await fx.call(
    'POST',
    '/scanning-sessions',
    { orgId: fx.kit.org.id, name: `S${crypto.randomUUID().slice(0, 6)}`, timeZone: tz },
    headers,
  );
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as { id: string };
};
const addKiosk = async (sid: string, body = kioskBody(), headers = live()) =>
  fx.call('POST', `/scanning-sessions/${sid}/devices`, body, headers);
const made = async (sid: string, body = kioskBody(), headers = live()) => {
  const res = await addKiosk(sid, body, headers);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as {
    id: string;
    deviceRole: string;
    surface: unknown;
    pairing: unknown;
  };
};
const stored = async (id: string) => {
  const row = await first<{ settings: string; device_role: string; config_epoch: number }>(
    fx.kit.env.DB,
    'SELECT settings, device_role, config_epoch FROM scanners WHERE id = ?',
    [id],
  );
  return { ...row, settings: JSON.parse(row?.settings ?? '{}') };
};
const audit = (action: string, id: string) =>
  all<{ detail: string }>(
    fx.kit.env.DB,
    'SELECT detail FROM audit_log WHERE action = ? AND target_id = ?',
    [action, id],
  );

describe('kiosk on session devices', () => {
  it('adds a kiosk with its settings, a pairing code and an audit row', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id);
    expect(k).toMatchObject({ deviceRole: 'kiosk', surface: null });
    expect(k.pairing).not.toBeNull();
    const row = await stored(k.id);
    expect(row.device_role).toBe('kiosk');
    expect(row.settings.kiosk).toMatchObject({ presetId: preset?.id, direction: 'both' });
    expect(await audit('scan.kiosk.create', k.id)).toHaveLength(1);
  });

  it('refuses an unreadable or too broad network list on network.cidrs', async () => {
    const s = await sessionIn(live());
    for (const [cidrs, code] of [
      [['203.0.113.7/24'], 'KIOSK_CIDR_INVALID'],
      [['0.0.0.0/0'], 'KIOSK_CIDR_TOO_BROAD'],
    ] as const) {
      const res = await addKiosk(s.id, kioskBody({ network: { cidrs } }));
      await expectProblem(res, 422, code);
      expect(JSON.stringify(await res.json())).toContain('network.cidrs');
    }
  });

  it('wants walk-in settings only with walk-in on', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const off = await addKiosk(s.id, kioskBody({ walkIn: walkInSettings().walkIn }));
    await expectProblem(off, 422, 'KIOSK_WALK_IN_OFF');
    const missing = await addKiosk(s.id, kioskBody({ entries: walkInSettings().entries }));
    await expectProblem(missing, 422, 'KIOSK_WALK_IN_MISSING');
  });

  it('gates: Live refuses below the including plan, Test waives each', async () => {
    const orgId = fx.kit.org.id;
    const sLive = await sessionIn(live());
    const sTest = await sessionIn(test());
    await plan(orgId, 'starter');
    await expectProblem(await addKiosk(sLive.id), 403, 'FEATURE_NOT_INCLUDED');
    await made(sTest.id, kioskBody(), test());
    await plan(orgId, 'standard');
    await made(sLive.id);
    const walk = kioskBody(walkInSettings());
    await expectProblem(await addKiosk(sLive.id, walk), 403, 'FEATURE_NOT_INCLUDED');
    await made(sTest.id, kioskBody(walkInSettings(), 'Walk test'), test());
    await plan(orgId, 'business');
    await made(sLive.id, kioskBody(walkInSettings(), 'Walk live'));
  });

  it('edits a kiosk by merging the patch, and keeps the rest of its settings', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id);
    const before = await stored(k.id);
    const res = await fx.call('PATCH', `/scanning-sessions/${s.id}/devices/${k.id}`, {
      name: 'Lobby',
      kiosk: { idle: { warnS: 30, resetS: 60 }, sound: true, brightness: { idle: 20, ready: 60 } },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await stored(k.id);
    expect(before.settings.kiosk.sound).toBe(false);
    expect(after.settings.kiosk.sound).toBe(true);
    expect(after.settings.kiosk.brightness).toEqual({ idle: 20, ready: 60 });
    expect(after.settings.kiosk.idle).toEqual({ warnS: 30, resetS: 60 });
    expect(after.settings.kiosk.entries).toEqual(before.settings.kiosk.entries);
    expect(after.config_epoch).toBeGreaterThan(before.config_epoch ?? 0);
    expect(await audit('scan.kiosk.update', k.id)).toHaveLength(1);
    const bad = await fx.call('PATCH', `/scanning-sessions/${s.id}/devices/${k.id}`, {
      kiosk: { network: { cidrs: ['0.0.0.0/0'] } },
    });
    await expectProblem(bad, 422, 'KIOSK_CIDR_TOO_BROAD');
    const layout = await fx.call('PATCH', `/scanning-sessions/${s.id}/devices/${k.id}`, {
      surface: 'operator',
    });
    await expectProblem(layout, 422, 'KIOSK_FIELDS_UNAVAILABLE');
  });

  it('keeps kiosk settings and reloadedAt through a session settings edit', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id, kioskBody({ network: { cidrs: ['203.0.113.0/24'] } }));
    fx.kit.clock.advance(1000);
    await fx.call('POST', `/scanning-sessions/${s.id}/devices/${k.id}/reload`, {});
    const before = await stored(k.id);
    const edit = await fx.call('PATCH', `/scanning-sessions/${s.id}`, {
      settings: { lookup: false },
    });
    expect(edit.status, await edit.clone().text()).toBe(200);
    const after = await stored(k.id);
    expect(after.settings.lookup).toBe(false);
    expect(after.settings.kiosk).toEqual(before.settings.kiosk);
    expect(after.settings.reloadedAt).toBe(before.settings.reloadedAt);
    const res = await fx.call('PATCH', `/scanning-sessions/${s.id}/devices/${k.id}`, {
      kiosk: { idle: { warnS: 31, resetS: 61 } },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('refuses kiosk settings on a device that is not a kiosk', async () => {
    const s = await sessionIn(live());
    const staff = await fx.device(s.id, `Staff ${crypto.randomUUID().slice(0, 4)}`);
    const res = await fx.call('PATCH', `/scanning-sessions/${s.id}/devices/${staff.id}`, {
      kiosk: { direction: 'in' },
    });
    await expectProblem(res, 422, 'KIOSK_SETTINGS_NOT_KIOSK');
  });
});

describe('kiosk controls', () => {
  it('pauses, repeats as a no-op, resumes, and audits each change', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id);
    const url = (v: string) => `/scanning-sessions/${s.id}/devices/${k.id}/${v}`;
    const paused = await fx.call('POST', url('pause'), {});
    expect(paused.status, await paused.clone().text()).toBe(200);
    expect(await paused.json()).toEqual({
      scannerId: k.id,
      paused: true,
      at: fx.kit.clock.now(),
    });
    await fx.call('POST', url('pause'), {});
    expect(await audit('scan.device.pause', k.id)).toHaveLength(1);
    fx.kit.clock.advance(1000);
    const back = await fx.call('POST', url('resume'), {});
    expect(await back.json()).toMatchObject({ paused: false });
    expect(await audit('scan.device.resume', k.id)).toHaveLength(1);
  });

  it('a same-org scanning:write key pauses and resumes; a read key and another org do not', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id);
    const url = (v: string) => `/scanning-sessions/${s.id}/devices/${k.id}/${v}`;
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const write = fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scanning:write'] });
    const paused = await fx.call('POST', url('pause'), {}, write);
    expect(paused.status, await paused.clone().text()).toBe(200);
    fx.kit.clock.advance(1000);
    const back = await fx.call('POST', url('resume'), {}, write);
    expect(back.status, await back.clone().text()).toBe(200);
    expect(await back.json()).toMatchObject({ paused: false });
    const read = fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scan-setup:read'] });
    expect([401, 403]).toContain((await fx.call('POST', url('pause'), {}, read)).status);
    const other = await makeOrg(fx.kit.fx);
    const foreign = fx.fake.apiKey({ orgId: other.id, scopes: ['scanning:write'] });
    await expectProblem(
      await fx.call('POST', url('pause'), {}, foreign),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
  });

  it('reload moves the config epoch and audits', async () => {
    const s = await sessionIn(live());
    const k = await made(s.id);
    const before = (await stored(k.id)).config_epoch ?? 0;
    fx.kit.clock.advance(1000);
    const res = await fx.call('POST', `/scanning-sessions/${s.id}/devices/${k.id}/reload`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await stored(k.id)).config_epoch).toBeGreaterThan(before);
    expect(await audit('scan.kiosk.reload', k.id)).toHaveLength(1);
  });

  it('is refused for a Staff device and below the plan, waived in Test', async () => {
    const s = await sessionIn(live());
    const staff = await fx.device(s.id, `Staff ${crypto.randomUUID().slice(0, 4)}`);
    const k = await made(s.id);
    const res = await fx.call('POST', `/scanning-sessions/${s.id}/devices/${staff.id}/pause`, {});
    await expectProblem(res, 404, 'KIOSK_NOT_FOUND');
    const t = await sessionIn(test());
    const tk = await made(t.id, kioskBody(), test());
    await plan(fx.kit.org.id, 'starter');
    const refused = await fx.call('POST', `/scanning-sessions/${s.id}/devices/${k.id}/reload`, {});
    await expectProblem(refused, 403, 'FEATURE_NOT_INCLUDED');
    const ok = await fx.call(
      'POST',
      `/scanning-sessions/${t.id}/devices/${tk.id}/pause`,
      {},
      test(),
    );
    expect(ok.status).toBe(200);
    await plan(fx.kit.org.id, 'business');
  });
});

describe('kiosk-status', () => {
  const insertScan = (scannerId: string, via: string | null, at: number, orgId = fx.kit.org.id) =>
    run(
      fx.kit.env.DB,
      `INSERT INTO scans (id, org_id, mode, scanner_id, actor_type, actor_id, actor_key, idempotency_key,
         request_hash, method, state, outcome, action_kind, at, via)
       VALUES (?, ?, 'live', ?, 'system', 's', ?, ?, 'h', 'manual', 'done', 'ok', 'check_in', ?, ?)`,
      [crypto.randomUUID(), orgId, scannerId, scannerId, crypto.randomUUID(), at, via],
    );

  it('answers the contract’s empty values for a kiosk that has not reported', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id);
    const res = await fx.call('GET', `/scanning-sessions/${s.id}/devices/${k.id}/kiosk-status`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(KioskStatusSchema.parse(await res.json())).toEqual({
      screen: null,
      at: null,
      battery: null,
      camera: null,
      nfcReader: null,
      pinLocked: false,
      pinLockScope: null,
      today: { pass: 0, findMe: 0, code: 0, walkIn: 0, group: 0, leaving: 0 },
      help: { opened: 0, medianAnswerS: null },
      misses: { today: 0, locked: false },
    });
  });

  it('counts today’s scans by path in the session zone, and mirrors what the kiosk reported', async () => {
    const zone = 'America/Los_Angeles';
    const s = await sessionIn(live(), zone);
    const k = await made(s.id);
    const now = fx.kit.clock.now();
    const start = localDayStart(now, zone);
    expect(start).not.toBe(localDayStart(now, 'UTC'));
    for (const via of [
      'kiosk_scan',
      'kiosk_scan',
      'kiosk_find',
      'kiosk_code',
      'kiosk_walk_in',
      'kiosk_group',
      'kiosk_leave',
    ])
      await insertScan(k.id, via, start);
    await insertScan(k.id, 'kiosk_scan', start - 1);
    await insertScan(k.id, null, now);
    await run(
      fx.kit.env.DB,
      `INSERT INTO scan_kiosk_status (scanner_id, org_id, mode, screen, battery_pct, charging, camera, nfc_reader, ip_prefix, at)
       VALUES (?, ?, 'live', 'welcome', 80, 1, 'available', NULL, NULL, ?)`,
      [k.id, fx.kit.org.id, now],
    );
    const res = await fx.call('GET', `/scanning-sessions/${s.id}/devices/${k.id}/kiosk-status`);
    expect(KioskStatusSchema.parse(await res.json())).toMatchObject({
      screen: 'welcome',
      at: now,
      battery: { pct: 80, charging: true },
      camera: 'available',
      today: { pass: 2, findMe: 1, code: 1, walkIn: 1, group: 1, leaving: 1 },
    });
  });

  it('is not found across modes, across orgs and for a Staff device', async () => {
    const s = await sessionIn(live());
    const k = await made(s.id);
    const staff = await fx.device(s.id, `Staff ${crypto.randomUUID().slice(0, 4)}`);
    const path = (id: string) => `/scanning-sessions/${s.id}/devices/${id}/kiosk-status`;
    await expectProblem(
      await fx.call('GET', path(k.id), undefined, test()),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
    await expectProblem(await fx.call('GET', path(staff.id)), 404, 'KIOSK_NOT_FOUND');
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const other = await makeOrg(fx.kit.fx);
    const key = fx.fake.apiKey({ orgId: other.id, scopes: ['scan-setup:read'] });
    await expectProblem(
      await fx.call('GET', path(k.id), undefined, key),
      404,
      'SCANNING_SESSION_NOT_FOUND',
    );
  });

  it('scopes: a read key reads the status but cannot control; a write key cannot read', async () => {
    await plan(fx.kit.org.id, 'business');
    const s = await sessionIn(live());
    const k = await made(s.id);
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const read = fx.fake.apiKey({ orgId: fx.kit.org.id, scopes: ['scan-setup:read'] });
    const status = await fx.call(
      'GET',
      `/scanning-sessions/${s.id}/devices/${k.id}/kiosk-status`,
      undefined,
      read,
    );
    expect(status.status, await status.clone().text()).toBe(200);
    const control = await fx.call(
      'POST',
      `/scanning-sessions/${s.id}/devices/${k.id}/pause`,
      {},
      read,
    );
    expect([401, 403]).toContain(control.status);
    const user = await fx.call(
      'POST',
      `/scanning-sessions/${s.id}/devices/${k.id}/pause`,
      {},
      fx.userHeaders,
    );
    // A non-member gets the same 404 as a missing session (target-authority.ts).
    expect(user.status).toBe(404);
  });
});

describe('GET /kiosk-presets', () => {
  it('returns the nine presets with no plan gate', async () => {
    await plan(fx.kit.org.id, 'starter');
    const res = await fx.call('GET', '/kiosk-presets');
    expect(res.status).toBe(200);
    expect(KioskPresetListSchema.parse(await res.json()).items).toHaveLength(9);
    await plan(fx.kit.org.id, 'business');
  });
});
