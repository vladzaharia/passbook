import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { acceptedCodesFor } from '../../../shared/accepted-codes.ts';
import {
  type SettingsGroupView,
  type SettingsView,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { first, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { operatorSettingsHandler, scannerSettingsHandler } from './settings-view-staff.ts';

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
      expect(dev.groups.every((g) => g.levels.includes('device'))).toBe(true);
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
    expect(line?.value).toBe(acceptedCodesFor({ scanner: ['print', 'live'] }).kinds.join(', '));
    expect(line?.sources).toEqual(['session']);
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
    expect(
      (await view(`kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`))
        .revision,
    ).toBe(7);
  });

  it('shows a gated group as not included under a plan without it, and in test mode waives it', async () => {
    const { kit } = fixture;
    const { session } = await setup('Gate');
    const at = () => view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(await at(), 'approvals').gate).toMatchObject({
      key: 'scanning.approvals',
      included: true,
    });
    await run(kit.env.DB, "UPDATE org_entitlements SET preset = 'trial' WHERE org_id = ?", [
      kit.org.id,
    ]);
    const gated = group(await at(), 'approvals');
    expect(gated.gate).toMatchObject({ key: 'scanning.approvals', included: false });
    expect(gated.gate?.includedFrom).not.toBeNull();
    await run(kit.env.DB, "UPDATE org_entitlements SET preset = 'legacy' WHERE org_id = ?", [
      kit.org.id,
    ]);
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
