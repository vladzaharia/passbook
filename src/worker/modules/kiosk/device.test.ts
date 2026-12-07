import { beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, makeOrg, setLimit } from '../../../../test/helpers/index.ts';
import { KioskConfigSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { kioskSettings, pairKiosk } from './lookup-test-fixtures.ts';
import { insertAgreement } from './refs-test-fixtures.ts';
import { upsertKioskStatus } from './repo-status-write.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  Promise.resolve(
    app.request(
      `${ORIGIN}/api/v1/scan${path}`,
      {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      kit.env,
      {
        waitUntil: () => undefined,
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext,
    ),
  );
const beat = (headers: Record<string, string>, over: Record<string, unknown> = {}) =>
  send('POST', '/kiosk/heartbeat', headers, { screen: 'home', camera: 'available', ...over });
const statusRow = (id: string) =>
  first<Record<string, unknown>>(
    kit.env.DB,
    'SELECT * FROM scan_kiosk_status WHERE scanner_id = ?',
    [id],
  );
const epochOf = async (id: string) =>
  (
    await first<{ config_epoch: number }>(
      kit.env.DB,
      'SELECT config_epoch FROM scanners WHERE id = ?',
      [id],
    )
  )?.config_epoch;

describe('GET /scan/kiosk/config', () => {
  it('answers the strict config for the kiosk under its plan', async () => {
    const k = await pairKiosk(kit, templateId, { hours: null });
    const res = await send('GET', '/kiosk/config', k.headers);
    expect(res.status, await res.clone().text()).toBe(200);
    const config = KioskConfigSchema.parse(await res.json());
    expect(config).toMatchObject({
      mode: 'live',
      configEpoch: await epochOf(k.id),
      walkIn: null,
      hostPicker: false,
      readerEpoch: 0,
      type: 'kiosk',
      view: { type: 'kiosk' },
      help: { unstaffedText: 'Please see the desk.' },
    });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('carries the Sound setting, off by default', async () => {
    const off = await pairKiosk(kit, templateId);
    const on = await pairKiosk(kit, templateId, { sound: true });
    const get = async (h: Record<string, string>) =>
      KioskConfigSchema.parse(await (await send('GET', '/kiosk/config', h)).json());
    expect((await get(off.headers)).sound).toBe(false);
    expect((await get(on.headers)).sound).toBe(true);
  });

  it('carries the Brightness setting only when the admin set one', async () => {
    const none = await pairKiosk(kit, templateId);
    const set = await pairKiosk(kit, templateId, { brightness: { mode: 'fixed', fixed: 50 } });
    const get = async (h: Record<string, string>) =>
      KioskConfigSchema.parse(await (await send('GET', '/kiosk/config', h)).json());
    expect((await get(none.headers)).brightness).toBeUndefined();
    expect((await get(set.headers)).brightness).toEqual({ mode: 'fixed', fixed: 50 });
  });

  it('helpConnected follows scanning.approvals, and Test mode waives it', async () => {
    const live = await pairKiosk(kit, templateId);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.approvals', 0);
    const off = KioskConfigSchema.parse(
      await (await send('GET', '/kiosk/config', live.headers)).json(),
    );
    expect(off.helpConnected).toBe(false);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.approvals', 1);
    const on = KioskConfigSchema.parse(
      await (await send('GET', '/kiosk/config', live.headers)).json(),
    );
    expect(on.helpConnected).toBe(true);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.approvals', 0);
    const test = await pairKiosk(kit, templateId, {}, { mode: 'test' });
    const waived = KioskConfigSchema.parse(
      await (await send('GET', '/kiosk/config', test.headers)).json(),
    );
    expect(waived).toMatchObject({ mode: 'test', helpConnected: true });
  });

  it('hides walk-in while a configured agreement cannot be accepted', async () => {
    const live = await insertAgreement(kit.env.DB, kit.org.id, 'live', null, 'published');
    const draftOnly = await insertAgreement(kit.env.DB, kit.org.id, 'live', null, 'draft');
    const walkIn = {
      templateId,
      fields: [
        { key: 'firstName', required: true },
        { key: 'visiting', required: false },
      ],
      emailHost: false,
      handoff: 'qr',
    } as const;
    const entries = { pass: true, findMe: true, code: false, walkIn: true, leaving: true };
    const config = async (agreementIds: string[]) => {
      const k = await pairKiosk(kit, templateId, {
        entries,
        walkIn: { ...walkIn, fields: [...walkIn.fields], agreementIds },
      });
      const res = await send('GET', '/kiosk/config', k.headers);
      expect(res.status, await res.clone().text()).toBe(200);
      return KioskConfigSchema.parse(await res.json());
    };
    expect((await config([live])).walkIn).not.toBeNull();
    const unpublished = await config([live, draftOnly]);
    expect(unpublished.walkIn).toBeNull();
    expect(unpublished.entries.walkIn).toBe(false);
    await run(kit.env.DB, 'UPDATE scan_agreements SET archived_at = 5 WHERE id = ?', [live]);
    expect((await config([live])).walkIn).toBeNull();
  });

  it('carries walk-in and its current agreement text only on a plan that has it', async () => {
    const agreementId = await insertAgreement(kit.env.DB, kit.org.id, 'live');
    const versionId = crypto.randomUUID();
    await run(
      kit.env.DB,
      `INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at)
       VALUES (?, ?, ?, 'live', 1, 'House rules', 'Be kind.', 1, 1)`,
      [versionId, agreementId, kit.org.id],
    );
    const k = await pairKiosk(kit, templateId, {
      ...kioskSettings(),
      entries: { pass: true, findMe: true, code: false, walkIn: true, leaving: true },
      walkIn: {
        templateId,
        fields: [
          { key: 'firstName', required: true },
          { key: 'visiting', required: false },
        ],
        agreementIds: [agreementId],
        emailHost: false,
        handoff: 'qr',
      },
    });
    await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 0);
    const without = KioskConfigSchema.parse(
      await (await send('GET', '/kiosk/config', k.headers)).json(),
    );
    expect(without).toMatchObject({ walkIn: null, hostPicker: false });
    expect(without.entries.walkIn).toBe(false);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
    const withPlan = KioskConfigSchema.parse(
      await (await send('GET', '/kiosk/config', k.headers)).json(),
    );
    expect(withPlan.hostPicker).toBe(true);
    expect(withPlan.walkIn?.agreements).toEqual([
      {
        agreementId,
        versionId,
        kind: 'agreement',
        title: 'House rules',
        body: 'Be kind.',
        minors: 'none',
      },
    ]);
  });

  it('is refused for a staff device', async () => {
    const staff = await kit.scanner({});
    await expectProblem(await send('GET', '/kiosk/config', staff.headers), 403, 'KIOSK_ONLY');
  });

  it('is refused for a signed-in admin', async () => {
    await expectProblem(
      await send('GET', '/kiosk/config', kit.admin()),
      401,
      'SCANNER_UNAUTHENTICATED',
    );
  });
});

describe('POST /scan/kiosk/heartbeat', () => {
  it('inserts, then replaces the status row, and stamps the reader', async () => {
    const k = await pairKiosk(kit, templateId);
    const first = await beat(k.headers, { battery: { pct: 80, charging: true } });
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await first.json()).toEqual({
      configEpoch: await epochOf(k.id),
      paused: false,
      type: 'kiosk',
      view: { type: 'kiosk' },
    });
    expect(await statusRow(k.id)).toMatchObject({
      org_id: kit.org.id,
      mode: 'live',
      screen: 'home',
      battery_pct: 80,
      charging: 1,
      camera: 'available',
      nfc_reader: null,
      at: kit.clock.now(),
    });
    kit.clock.advance(30_000);
    const reader = {
      state: 'ready',
      model: 'acr1552u',
      transport: 'usb',
      pinned: true,
      pinnedBy: 'staffMenu',
      label: null,
      firmware: null,
      battery: null,
      code: null,
    };
    const second = await beat(k.headers, {
      screen: 'welcome',
      camera: 'unavailable',
      nfcReader: reader,
      applied: { type: 'kiosk', configEpoch: 1, ok: true },
    });
    expect(second.status, await second.clone().text()).toBe(200);
    const row = await statusRow(k.id);
    expect(row).toMatchObject({
      screen: 'welcome',
      battery_pct: null,
      charging: null,
      camera: 'unavailable',
      at: kit.clock.now(),
    });
    expect(JSON.parse(String(row?.nfc_reader))).toMatchObject({
      state: 'ready',
      reportedAt: kit.clock.now(),
    });
    expect(
      await all(kit.env.DB, 'SELECT 1 FROM scan_kiosk_status WHERE scanner_id = ?', [k.id]),
    ).toHaveLength(1);
  });

  it('answers while paused with the flag, and the epoch moves', async () => {
    const k = await pairKiosk(kit, templateId);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    const before = (await (await beat(k.headers)).json()) as {
      paused: boolean;
      configEpoch: number;
    };
    expect(before.paused).toBe(true);
    kit.clock.advance(1000);
    await run(kit.env.DB, 'UPDATE scanners SET settings = ?, updated_at = ? WHERE id = ?', [
      JSON.stringify({
        ...JSON.parse(
          (
            await first<{ settings: string }>(
              kit.env.DB,
              'SELECT settings FROM scanners WHERE id = ?',
              [k.id],
            )
          )?.settings ?? '{}',
        ),
        reloadedAt: kit.clock.now(),
      }),
      kit.clock.now(),
      k.id,
    ]);
    const after = (await (await beat(k.headers)).json()) as { configEpoch: number };
    expect(after.configEpoch).toBeGreaterThan(before.configEpoch);
  });

  it('leaves the staff binding alone', async () => {
    const staff = await kit.staff('manager');
    const seen = kit.clock.now() - 55_000;
    const k = await pairKiosk(
      kit,
      templateId,
      {},
      { staffId: staff.id, staffSeenAt: seen, settings: { staffSignIn: true } },
    );
    expect((await beat(k.headers)).status).toBe(200);
    const row = await first<{ staff_seen_at: number; staff_id: string }>(
      kit.env.DB,
      'SELECT staff_seen_at, staff_id FROM scanners WHERE id = ?',
      [k.id],
    );
    expect(row).toEqual({ staff_seen_at: seen, staff_id: staff.id });
  });

  it('is refused for a staff device and for a bad body, and writes only its own row', async () => {
    const staff = await kit.scanner({});
    await expectProblem(await beat(staff.headers), 403, 'KIOSK_ONLY');
    const k = await pairKiosk(kit, templateId);
    expect((await beat(k.headers, { screen: 'nope' })).status).toBe(422);
    expect(await statusRow(k.id)).toBeNull();
    await beat(k.headers);
    expect(await statusRow(k.id)).not.toBeNull();
    expect(await statusRow(staff.id)).toBeNull();
  });
});

describe('kiosk status tenancy', () => {
  const write = (scanner: { id: string; orgId: string; mode: string }) =>
    upsertKioskStatus(kit.env.DB, scanner, {
      screen: 'home',
      batteryPct: null,
      charging: null,
      camera: 'available',
      nfcReader: null,
      ipPrefix: null,
      at: kit.clock.now(),
    });

  it("stores the heartbeat under the kiosk's own org and mode", async () => {
    const k = await pairKiosk(kit, templateId);
    await beat(k.headers);
    expect(await statusRow(k.id)).toMatchObject({ org_id: kit.org.id, mode: 'live' });
  });

  it('refuses a row for another org, another mode or a device that is not a kiosk', async () => {
    const k = await pairKiosk(kit, templateId);
    const other = await makeOrg(kit.fx);
    await expect(write({ id: k.id, orgId: other.id, mode: 'live' })).rejects.toThrow(
      /kiosk_status_tenant/,
    );
    await expect(write({ id: k.id, orgId: kit.org.id, mode: 'test' })).rejects.toThrow(
      /kiosk_status_tenant/,
    );
    const staff = await kit.scanner({});
    await expect(write({ id: staff.id, orgId: kit.org.id, mode: 'live' })).rejects.toThrow(
      /kiosk_status_tenant/,
    );
    expect(await statusRow(k.id)).toBeNull();
    expect(await statusRow(staff.id)).toBeNull();
  });
});
