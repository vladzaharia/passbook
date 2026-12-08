import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { acceptedCodesFor } from '../../../shared/accepted-codes.ts';
import {
  galleryIds,
  type SettingsGroupView,
  type SettingsView,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { ScanningSessionDetailSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { ARRANGEMENT_KEYS } from '../../../shared/scan-arrangements.ts';
import { BASELINE_INPUT, deriveAll } from '../../../shared/scan-derive.ts';
import { scanSettingsGroups } from '../../../shared/scan-settings-groups.ts';
import { PRESET_SPECS, type PresetSpec } from '../../../shared/scan-setup-presets.ts';
import { first, run } from '../../platform/db.ts';
import type { DeriveContext } from './derive-input.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import { effectiveSessionSettings } from './scanning-session-dto.ts';
import { CREATION_SETTINGS } from './scanning-session-insert.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { operatorSettingsHandler, scannerSettingsHandler } from './settings-view-staff.ts';

const BASELINE_DERIVE: DeriveContext = {
  derived: deriveAll(BASELINE_INPUT),
  facts: { boundManager: false },
};

const fixture = scanningSessionsFixture();
const get = (path: string, headers?: Record<string, string>) =>
  fixture.call('GET', path, undefined, headers);

async function view(query: string): Promise<SettingsView> {
  const res = await get(`/screen-settings?${query}`);
  expect(res.status, query).toBe(200);
  return SettingsViewSchema.parse(await res.json());
}
const group = (v: SettingsView, key: string): SettingsGroupView => {
  const found = v.groups.find((g) => g.key === key);
  if (!found) throw new Error(`no group ${key}`);
  return found;
};

async function setup(name: string) {
  const session = await fixture.parent(name);
  const device = await fixture.device(session.id, `${name} door`);
  return { session, device };
}
const putOrg = (values: Record<string, unknown>) =>
  fixture.call('PUT', '/settings', { scope: `org:${fixture.kit.org.id}`, values });

describe('scanner and operator settings view', () => {
  beforeAll(fixture.setup);

  it('serves each level for scanner and operator, listing only the groups of that level', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Levels');
    for (const kind of ['scanner', 'operator']) {
      const org = await view(`kind=${kind}&level=org&orgId=${kit.org.id}`);
      expect(org.groups.map((g) => g.key)).toEqual([
        'noteSuggestions',
        'lookupLimit',
        'undoWindow',
        'resultFrame',
        'acceptedCodes',
      ]);
      expect(org.presets).toEqual([]);
      const sess = await view(`kind=${kind}&level=session&sessionId=${session.id}`);
      expect(sess.groups.map((g) => g.key)).toContain('admission');
      expect(sess.groups.map((g) => g.key)).not.toContain('arrangement');
      for (const g of sess.groups) expect(g.levels).toContain('session');
      const setupView = await view(`kind=${kind}&level=setup&deviceId=${device.id}`);
      expect(setupView.groups.map((g) => g.key).sort()).toEqual(['acceptedCodes', 'arrangement']);
      const dev = await view(
        `kind=${kind}&level=device&sessionId=${session.id}&deviceId=${device.id}`,
      );
      expect(dev.groups.map((g) => g.key)).toContain('arrangement');
      expect(
        dev.groups
          .filter((g) => g.key !== 'acceptedCodes')
          .every((g) => g.levels.includes('device')),
      ).toBe(true);
      expect(dev.kind).toBe(kind);
    }
  });

  it('resolves default, org, session and device, with the parent value of each level', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Chain');
    const orgOf = () => view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    expect(group(await orgOf(), 'undoWindow')).toMatchObject({ source: 'default', value: 10 });
    expect(group(await orgOf(), 'resultFrame')).toMatchObject({ source: 'default', value: true });
    expect((await putOrg({ 'scan.resultFrame': false })).status).toBe(200);
    expect(group(await orgOf(), 'resultFrame')).toMatchObject({
      source: 'org',
      value: false,
      parentSource: 'default',
    });
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify({ direction: 'out', appearance: 'dark' }),
      session.id,
    ]);
    await run(kit.env.DB, 'UPDATE scanning_devices SET overrides = ? WHERE scanner_id = ?', [
      JSON.stringify({ appearance: 'light' }),
      device.id,
    ]);
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'direction')).toMatchObject({ source: 'session', value: 'out' });
    const dev = await view(
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    expect(group(dev, 'appearance')).toMatchObject({
      source: 'device',
      value: 'light',
      parentSource: 'session',
      parentValue: 'dark',
    });
    expect(group(dev, 'direction')).toMatchObject({ source: 'session', value: 'out' });
  });

  it('defaults the photo to what the door applies', async () => {
    const { kit } = fixture;
    const { session } = await setup('Photo');
    const { showPhoto: _omitted, ...withoutPhoto } = DEFAULT_SETTINGS;
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify(withoutPhoto),
      session.id,
    ]);
    const row = await scanningSessionRow(kit.env.DB, null, session.id);
    const door = row ? effectiveSessionSettings(row, null, BASELINE_DERIVE) : null;
    const photo = group(await view(`kind=scanner&level=session&sessionId=${session.id}`), 'photo');
    expect(door).not.toBeNull();
    expect(door?.showPhoto).not.toBe(false);
    expect(photo).toMatchObject({ source: 'default', value: true });
  });

  it('shows the setup row as source setup and arrangement as the preset', async () => {
    const { kit } = fixture;
    const { device } = await setup('Setup');
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ display: { arrangement: 'auto' } }),
      device.id,
    ]);
    const v = await view(`kind=operator&level=setup&deviceId=${device.id}`);
    expect(group(v, 'arrangement')).toMatchObject({ source: 'setup', value: 'auto' });
    expect(v.presets).toEqual([
      { gallery: 'arrangement', id: 'auto', source: 'setup', edited: false },
    ]);
  });

  it('computes the accepted codes line with the server merge', async () => {
    const { kit } = fixture;
    const { session } = await setup('Codes');
    expect((await putOrg({ 'scan.acceptedCodes': ['live', 'secure-nfc', 'typed'] })).status).toBe(
      200,
    );
    const orgView = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    const orgLine = group(orgView, 'acceptedCodes').effective?.[0];
    expect(orgLine?.value).toBe(
      acceptedCodesFor({ org: ['live', 'secure-nfc', 'typed'] }).kinds.join(', '),
    );
    expect(orgLine).toMatchObject({ sources: ['org'], rule: 'most_specific' });
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['print', 'live'] } }),
      session.id,
    ]);
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    const line = group(sess, 'acceptedCodes').effective?.[0];
    expect(line?.value).toBe(
      acceptedCodesFor({
        org: ['live', 'secure-nfc', 'typed'],
        scanner: ['print', 'live'],
      }).kinds.join(', '),
    );
    expect(line?.sources).toEqual(['session']);
  });

  it('shows accepted codes read-only at the device from the door-side merge', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('DeviceCodes');
    const at = `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`;
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['live'] } }),
      device.id,
    ]);
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      '{}',
      session.id,
    ]);
    const fromSetup = group(await view(at), 'acceptedCodes');
    expect(fromSetup.levels).not.toContain('device');
    expect(fromSetup.source).toBe('setup');
    expect(fromSetup.effective?.[0]?.value).toBe(
      acceptedCodesFor({ scanner: ['live'] }).kinds.join(', '),
    );
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['print', 'live'] } }),
      session.id,
    ]);
    const fromSession = group(await view(at), 'acceptedCodes');
    expect(fromSession.source).toBe('session');
    expect(fromSession.effective?.[0]).toMatchObject({ sources: ['session'] });
  });

  it('sources each revision from its level', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Revisions');
    const org = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    await putOrg({ 'scan.resultFrame': false });
    const after = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    expect(after.revision).toBe(
      (
        await first<{ config_revision: number }>(
          kit.env.DB,
          'SELECT config_revision FROM orgs WHERE id = ?',
          [kit.org.id],
        )
      )?.config_revision ?? 0,
    );
    expect(org.revision).toBeLessThanOrEqual(after.revision);
    const sessionRow = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    const stamp = 4242;
    await run(kit.env.DB, 'UPDATE scanning_sessions SET updated_at = ? WHERE id = ?', [
      stamp,
      session.id,
    ]);
    expect((await view(`kind=scanner&level=session&sessionId=${session.id}`)).revision).toBe(stamp);
    expect(sessionRow.revision).not.toBe(stamp);
    await run(kit.env.DB, 'UPDATE scanners SET setup_revision = 7 WHERE id = ?', [device.id]);
    expect((await view(`kind=scanner&level=setup&deviceId=${device.id}`)).revision).toBe(7);
    const atDevice = `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`;
    const dev = await view(atDevice);
    const row = await scanningDeviceRow(kit.env.DB, kit.org.id, device.id);
    expect(dev.revision).toBe(row ? deviceConfigRevision(row) : -1);
    const patch = (revision: number, appearance: string) =>
      fixture.call('PATCH', `/scanning-sessions/${session.id}/devices/${device.id}`, {
        overrides: { appearance },
        revision,
      });
    expect((await patch(dev.revision, 'dark')).status).toBe(200);
    const stale = await patch(dev.revision, 'light');
    expect(stale.status).toBe(409);
    expect((await stale.json()) as { code: string }).toMatchObject({
      code: 'SCANNING_DEVICE_CHANGED',
    });
    const next = await view(atDevice);
    expect(next.revision).not.toBe(dev.revision);
    expect(group(next, 'appearance')).toMatchObject({ source: 'device', value: 'dark' });
    expect((await patch(next.revision, 'light')).status).toBe(200);
  });

  it('shows a gated group as not included under a plan without it, and in test mode waives it', async () => {
    const { kit } = fixture;
    const { session } = await setup('Gate');
    const at = () => view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(await at(), 'approvals').gate).toMatchObject({
      key: 'scanning.approvals',
      included: true,
    });
    const testHeaders = fixture.fake.admin({ mode: 'test' });
    const created = await fixture.call(
      'POST',
      '/scanning-sessions',
      { orgId: kit.org.id, name: 'Gate test', timeZone: 'UTC' },
      testHeaders,
    );
    expect(created.status).toBe(201);
    const testSession = ScanningSessionDetailSchema.parse(await created.json());
    const testAt = async () =>
      SettingsViewSchema.parse(
        await (
          await fixture.call(
            'GET',
            `/screen-settings?kind=scanner&level=session&sessionId=${testSession.id}`,
            undefined,
            testHeaders,
          )
        ).json(),
      );
    try {
      await run(kit.env.DB, "UPDATE org_entitlements SET preset = 'trial' WHERE org_id = ?", [
        kit.org.id,
      ]);
      const gated = group(await at(), 'approvals');
      expect(gated.gate).toMatchObject({ key: 'scanning.approvals', included: false });
      expect(gated.gate?.includedFrom).not.toBeNull();
      expect(group(await testAt(), 'approvals').gate).toMatchObject({ included: true });
    } finally {
      await run(kit.env.DB, "UPDATE org_entitlements SET preset = 'legacy' WHERE org_id = ?", [
        kit.org.id,
      ]);
    }
  });

  it('shows the built-in default of a group nothing stores, never null', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Defaults');
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      '{}',
      session.id,
    ]);
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'sound')).toMatchObject({ source: 'default', value: false });
    expect(group(sess, 'identify')).toMatchObject({ source: 'default', value: 'off' });
    expect(group(sess, 'camera')).toMatchObject({ source: 'default', value: 'on' });
    expect(group(sess, 'approvals')).toMatchObject({ source: 'default', value: 'managers' });
    expect(group(sess, 'photo')).toMatchObject({ source: 'default', value: true });
    expect(group(sess, 'flow')).toMatchObject({ source: 'default', value: 'auto' });
    expect(group(sess, 'monitorAudience')).toMatchObject({ source: 'default', value: 'public' });
    const dev = await view(
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    expect(group(dev, 'appearance')).toMatchObject({ source: 'default', value: 'system' });
    expect(group(dev, 'arrangement')).toMatchObject({ source: 'default', value: 'auto' });
    expect(group(dev, 'appearance').parentValue).toBe('system');
  });

  it('lets a null result frame follow the org, and reads each level at its own path', async () => {
    const { kit } = fixture;
    const { session } = await setup('Follow');
    expect((await putOrg({ 'scan.resultFrame': false })).status).toBe(200);
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify({ resultFrame: null }),
      session.id,
    ]);
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'resultFrame')).toMatchObject({ source: 'org', value: false });
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify({ resultFrame: true }),
      session.id,
    ]);
    const own = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(own, 'resultFrame')).toMatchObject({
      source: 'session',
      value: true,
      parentSource: 'org',
      parentValue: false,
    });
  });

  it('overrides the arrangement at the device over its setup parent', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Arrange');
    const [first, second] = ARRANGEMENT_KEYS.filter((k) => k !== 'auto');
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ display: { arrangement: first } }),
      device.id,
    ]);
    await run(kit.env.DB, 'UPDATE scanning_devices SET overrides = ? WHERE scanner_id = ?', [
      JSON.stringify({ display: { arrangement: second } }),
      device.id,
    ]);
    const dev = await view(
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    expect(group(dev, 'arrangement')).toMatchObject({
      source: 'device',
      value: second,
      parentSource: 'setup',
      parentValue: first,
    });
    expect(dev.presets).toEqual([
      { gallery: 'arrangement', id: second, source: 'device', edited: false },
    ]);
  });

  it('merges accepted codes at the setup level from the scanner row', async () => {
    const { kit } = fixture;
    const { device } = await setup('SetupCodes');
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['print'] } }),
      device.id,
    ]);
    const orgGroup = group(
      await view(`kind=scanner&level=org&orgId=${kit.org.id}`),
      'acceptedCodes',
    );
    const v = await view(`kind=scanner&level=setup&deviceId=${device.id}`);
    const line = group(v, 'acceptedCodes').effective?.[0];
    expect(line?.sources).toEqual(['setup']);
    expect(line?.value).toBe(
      acceptedCodesFor({
        ...(orgGroup.source === 'org' ? { org: orgGroup.value as never } : {}),
        scanner: ['print'],
      }).kinds.join(', ') || 'None',
    );
  });

  it('omits the tags group while the platform tag switch is off', async () => {
    const { session } = await setup('Tags');
    const at = () => view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect((await at()).groups.map((g) => g.key)).toContain('tags');
    expect(
      (
        await fixture.call('PUT', '/settings', {
          scope: 'platform',
          values: { 'nfc.tagsEnabled': false },
        })
      ).status,
    ).toBe(200);
    try {
      expect((await at()).groups.map((g) => g.key)).not.toContain('tags');
    } finally {
      await fixture.call('PUT', '/settings', {
        scope: 'platform',
        values: { 'nfc.tagsEnabled': true },
      });
    }
    expect((await at()).groups.map((g) => g.key)).toContain('tags');
  });

  it('refuses stored JSON it cannot read', async () => {
    const { kit } = fixture;
    const { session } = await setup('Unreadable');
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      '5',
      session.id,
    ]);
    const res = await get(`/screen-settings?kind=scanner&level=session&sessionId=${session.id}`);
    expect(res.status).toBe(500);
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'SCREEN_VIEW_INVALID' });
  });

  it('refuses a revoked scanner at the device level', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('RevokedDevice');
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      device.id,
    ]);
    const res = await get(
      `/screen-settings?kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    expect(res.status).toBe(404);
  });

  it('infers a look preset only from values that differ from creation and match one preset', async () => {
    const { kit } = fixture;
    const { session } = await setup('Presets');
    const look = async (settings: unknown) => {
      await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
        JSON.stringify(settings),
        session.id,
      ]);
      const v = await view(`kind=scanner&level=session&sessionId=${session.id}`);
      return v.presets.find((p) => p.gallery === 'look');
    };
    expect(await look({})).toBeUndefined();
    expect(await look({ checkIn: { mode: 'in_out' }, hardLimit: true })).toEqual({
      gallery: 'look',
      id: 'capacity',
      source: 'session',
      edited: false,
    });
    expect(
      await look({ checkIn: { mode: 'in_out' }, hardLimit: true, lookup: false }),
    ).toBeUndefined();
    expect(await look({ checkIn: { mode: 'single' } })).toBeUndefined();
    expect(await look({ checkIn: { mode: 'unlimited' }, lookup: true })).toBeUndefined();
  });

  it('reads a created session as no preset, and each preset session as itself or null', async () => {
    const { kit } = fixture;
    const { session } = await setup('PresetsAll');
    const created = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(created.presets.find((p) => p.gallery === 'look')).toBeUndefined();
    const resolved: Record<string, string | null> = {};
    for (const id of galleryIds('scanner', 'look') ?? []) {
      const spec = (PRESET_SPECS as Readonly<Record<string, PresetSpec | undefined>>)[id];
      if (!spec?.fills) continue;
      await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
        JSON.stringify({ ...CREATION_SETTINGS, ...spec.more }),
        session.id,
      ]);
      const v = await view(`kind=scanner&level=session&sessionId=${session.id}`);
      resolved[id] = v.presets.find((p) => p.gallery === 'look')?.id ?? null;
    }
    expect(resolved).toEqual({
      club: 'club',
      capacity: 'capacity',
      conference: 'conference',
      counter: 'counter',
      gates: null,
      pickup: null,
      front_desk: null,
    });
  });

  it('shows the operator the same groups under its own kind', async () => {
    const { kit } = fixture;
    const { session } = await setup('OperatorKind');
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      '{}',
      session.id,
    ]);
    const v = await view(`kind=operator&level=session&sessionId=${session.id}`);
    expect(v.kind).toBe('operator');
    expect(group(v, 'lookup')).toMatchObject({ source: 'default', value: true });
  });

  it('never shows a group stored at both setup and session at the device level', () => {
    for (const kind of ['scanner', 'operator'] as const)
      for (const spec of scanSettingsGroups(kind)) {
        const levels = spec.levels as readonly string[];
        if (levels.includes('device'))
          expect(levels.includes('setup') && levels.includes('session'), spec.key).toBe(false);
      }
  });

  it('marks a group the device lacks as not on this device', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Caps');
    const caps = {
      width: 800,
      height: 600,
      touch: true,
      camera: 'unavailable',
      keyboard: true,
      nativeBarcode: false,
      surfaces: ['phone'],
      preferred: 'phone',
    };
    await run(kit.env.DB, 'UPDATE scanning_devices SET capabilities = ? WHERE scanner_id = ?', [
      JSON.stringify(caps),
      device.id,
    ]);
    const dev = await view(
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    expect(group(dev, 'camera').hidden).toBe('capability');
    expect(group(dev, 'flow').hidden).toBeUndefined();
  });

  it('hides another org, the other mode, a revoked scanner and another kind', async () => {
    const { kit } = fixture;
    const { session, device } = await setup('Tenant');
    const other = await makeOrg(kit.fx);
    const foreign = await makeScanner(kit.fx, { orgId: other.id });
    const testMode = await makeScanner(kit.fx, { orgId: kit.org.id, mode: 'test' });
    for (const id of [foreign.id, testMode.id]) {
      const res = await get(`/screen-settings?kind=scanner&level=setup&deviceId=${id}`);
      expect(res.status, id).toBe(404);
    }
    expect(
      (
        await get(
          `/screen-settings?kind=scanner&level=session&sessionId=${session.id}&orgId=${other.id}`,
        )
      ).status,
    ).toBe(404);
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      device.id,
    ]);
    const res = await get(`/screen-settings?kind=scanner&level=setup&deviceId=${device.id}`);
    expect(res.status).toBe(404);
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'SCANNER_NOT_FOUND' });
  });

  it('answers presets for the staff galleries and refuses another', () => {
    for (const handler of [scannerSettingsHandler, operatorSettingsHandler]) {
      expect(handler.presets('look').items.length).toBeGreaterThan(0);
      expect(handler.presets('arrangement').gallery).toBe('arrangement');
      expect(() => handler.presets('verdict_style')).toThrow();
    }
  });
});
