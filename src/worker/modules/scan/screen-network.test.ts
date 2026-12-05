import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { kioskBody, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, deviceAs, path } = t;
beforeAll(() => t.setup('Screen network'));

const LAN = ['203.0.113.0/24'];
const put = (id: string, body: object) => fx.call('PUT', `${path(id)}/network`, body);
const settingsOf = async (id: string) =>
  JSON.parse(
    (
      await first<{ settings: string }>(
        fx.kit.env.DB,
        'SELECT settings FROM scanners WHERE id = ?',
        [id],
      )
    )?.settings ?? '{}',
  ) as { network?: { cidrs: string[] }; kiosk?: { network: { cidrs: string[] } } };

describe('PUT …/devices/{deviceId}/network', () => {
  it('stores the list for a monitor, audits it, and clears it with an empty list', async () => {
    const id = await deviceAs('monitor', 'lock-monitor');
    const res = await put(id, { cidrs: LAN });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ cidrs: LAN });
    expect((await settingsOf(id)).network).toEqual({ cidrs: LAN });
    const audit = await all(
      fx.kit.env.DB,
      "SELECT id FROM audit_log WHERE action = 'scan.screen.network_update' AND target_id = ?",
      [id],
    );
    expect(audit).toHaveLength(1);
    const detail = await first<{ detail: string }>(
      fx.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan.screen.network_update' AND target_id = ?",
      [id],
    );
    expect(JSON.parse(detail?.detail ?? '{}')).toEqual({ before: [], after: LAN });
    expect((await put(id, { cidrs: [] })).status).toBe(200);
    expect((await settingsOf(id)).network).toEqual({ cidrs: [] });
  });

  it('refuses a broad or malformed list and a Staff device', async () => {
    const id = await deviceAs('customer', 'lock-customer');
    const broad = await put(id, { cidrs: ['0.0.0.0/4'] });
    expect(broad.status).toBe(422);
    expect(((await broad.json()) as { code?: string }).code).toBe('KIOSK_CIDR_TOO_BROAD');
    expect((await put(id, { cidrs: ['not-a-range'] })).status).toBe(422);
    const staff = await deviceAs('scanner', 'lock-staff');
    expect((await put(staff, { cidrs: LAN })).status).toBe(404);
  });
});

describe('a concurrent edit', () => {
  it('is refused when the list the caller loaded is not the stored one', async () => {
    const id = await deviceAs('monitor', 'lock-previous');
    expect((await put(id, { cidrs: LAN })).status).toBe(200);
    const stale = await put(id, { cidrs: ['198.51.100.0/24'], previous: [] });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { code?: string }).code).toBe('SCANNING_DEVICE_CHANGED');
    expect((await put(id, { cidrs: ['198.51.100.0/24'], previous: LAN })).status).toBe(200);
  });
});

describe('an unreadable stored list', () => {
  const breakList = (id: string) =>
    run(fx.kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ network: { cidrs: 'nope' } }),
      id,
    ]);

  it('is audited as unreadable and replaced by a saved list', async () => {
    const id = await deviceAs('monitor', 'lock-unreadable');
    await breakList(id);
    expect((await put(id, { cidrs: [], previous: null })).status).toBe(200);
    const row = await first<{ detail: string }>(
      fx.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'scan.screen.network_update' AND target_id = ?",
      [id],
    );
    expect(JSON.parse(row?.detail ?? '{}')).toEqual({ before: null, after: [] });
  });

  it('refuses a save made against an unreadable list once another admin saved a list', async () => {
    const id = await deviceAs('monitor', 'lock-unreadable-race');
    await breakList(id);
    expect((await put(id, { cidrs: LAN })).status).toBe(200);
    expect((await put(id, { cidrs: [], previous: null })).status).toBe(409);
    expect((await put(id, { cidrs: [], previous: [] })).status).toBe(409);
    expect((await put(id, { cidrs: [], previous: LAN })).status).toBe(200);
    await breakList(id);
    expect((await put(id, { cidrs: [], previous: [] })).status).toBe(409);
  });
});

describe('the lock across a device type switch', () => {
  it('refuses a switch to a kiosk while the screen list is unreadable', async () => {
    const id = await deviceAs('monitor', 'carry-unreadable');
    await run(fx.kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ network: { cidrs: 'nope' } }),
      id,
    ]);
    const res = await switchTo(id, 'kiosk', { kiosk: kioskBody });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code?: string }).code).toBe('SCREEN_SETTINGS_INVALID');
    const dry = await switchTo(id, 'kiosk', { kiosk: kioskBody, dryRun: true });
    expect(dry.status).toBe(200);
    expect(((await dry.json()) as { refusal?: { code?: string } }).refusal?.code).toBe(
      'SCREEN_SETTINGS_INVALID',
    );
  });

  it('a kiosk list moves to a monitor and back, and never over a list the target has', async () => {
    const id = await deviceAs('kiosk', 'carry');
    const locked = { ...kioskBody, network: { cidrs: LAN } };
    expect((await switchTo(id, 'kiosk', { kiosk: locked })).status).toBe(200);
    expect((await switchTo(id, 'monitor')).status).toBe(200);
    expect((await settingsOf(id)).network).toEqual({ cidrs: LAN });
    expect(
      (await switchTo(id, 'kiosk', { kiosk: { ...kioskBody, network: { cidrs: [] } } })).status,
    ).toBe(200);
    expect((await settingsOf(id)).kiosk?.network).toEqual({ cidrs: [] });
    expect((await switchTo(id, 'monitor')).status).toBe(200);
    const bare = await fx.call('POST', `${path(id)}/type`, {
      type: 'kiosk',
      revision: await t.revisionOf(id),
    });
    expect(bare.status).toBe(200);
    expect((await settingsOf(id)).kiosk?.network).toEqual({ cidrs: LAN });
    const other = ['198.51.100.0/24'];
    expect((await switchTo(id, 'customer')).status).toBe(200);
    expect((await put(id, { cidrs: other })).status).toBe(200);
    expect((await switchTo(id, 'kiosk', { kiosk: locked })).status).toBe(200);
    expect((await settingsOf(id)).kiosk?.network).toEqual({ cidrs: LAN });
    expect((await settingsOf(id)).network).toEqual({ cidrs: other });
  });

  it('keeps an unreadable kiosk list when the device becomes a monitor', async () => {
    const id = await deviceAs('kiosk', 'carry-broken');
    await run(fx.kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ kiosk: { network: { cidrs: LAN }, broken: true } }),
      id,
    ]);
    expect((await switchTo(id, 'monitor')).status).toBe(200);
    expect((await settingsOf(id)).network).toEqual({ cidrs: LAN });
  });
});

describe('the lock across a settings save', () => {
  it('a device override and a session settings edit keep the lock', async () => {
    const id = await deviceAs('monitor', 'lock-survives');
    expect((await put(id, { cidrs: LAN })).status).toBe(200);
    const edited = await fx.call('PATCH', path(id), { overrides: { monitorAudience: 'staff' } });
    expect(edited.status, await edited.clone().text()).toBe(200);
    expect((await settingsOf(id)).network).toEqual({ cidrs: LAN });
    const session = await fx.call('PATCH', `/scanning-sessions/${t.sessionId}`, {
      settings: { monitorAudience: 'staff' },
    });
    expect(session.status, await session.clone().text()).toBeLessThan(300);
    expect((await settingsOf(id)).network).toEqual({ cidrs: LAN });
  });
});
