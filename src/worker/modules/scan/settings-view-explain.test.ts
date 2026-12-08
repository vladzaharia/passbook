import { beforeAll, describe, expect, it } from 'vitest';
import {
  type SettingsGroupView,
  type SettingsView,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { explainGroups } from './settings-view-explain.ts';

const fixture = scanningSessionsFixture();

async function view(query: string): Promise<SettingsView> {
  const res = await fixture.call('GET', `/screen-settings?${query}`);
  expect(res.status, query).toBe(200);
  return SettingsViewSchema.parse(await res.json());
}
const group = (v: SettingsView, key: string): SettingsGroupView => {
  const found = v.groups.find((g) => g.key === key);
  if (!found) throw new Error(`no group ${key}`);
  return found;
};

describe('settings view because and heldBy', () => {
  beforeAll(fixture.setup);

  it('names the door as the holder of a security field on the device view', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Held door');
    const device = await fixture.device(session.id, 'Held door device');
    await run(kit.env.DB, 'UPDATE scanning_sessions SET settings = ? WHERE id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['print', 'live'] } }),
      session.id,
    ]);
    const dev = await view(
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    expect(group(dev, 'acceptedCodes').heldBy).toBe('session');
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'acceptedCodes').heldBy).toBeUndefined();
  });

  it('names the org as the holder of a field it sets', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Held org');
    expect(
      (
        await fixture.call('PUT', '/settings', {
          scope: `org:${kit.org.id}`,
          values: { 'scan.acceptedCodes': ['live'] },
        })
      ).status,
    ).toBe(200);
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'acceptedCodes').heldBy).toBe('org');
    const org = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    expect(group(org, 'acceptedCodes').heldBy).toBeUndefined();
  });

  it('gives a field nothing stores its derived because, and a preference no heldBy', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Derived');
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'hardLimit')).toMatchObject({ because: 'baseline' });
    expect(group(sess, 'hardLimit').heldBy).toBeUndefined();
    const org = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    expect(group(org, 'undoWindow').because).toBe('baseline');
    expect(group(org, 'undoWindow').heldBy).toBeUndefined();
    expect(group(org, 'resultFrame').heldBy).toBeUndefined();
  });

  it('reads an org-set resultFrame as set, not baseline', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Org frame');
    expect(
      (
        await fixture.call('PUT', '/settings', {
          scope: `org:${kit.org.id}`,
          values: { 'scan.resultFrame': false },
        })
      ).status,
    ).toBe(200);
    const org = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    expect(group(org, 'resultFrame')).toMatchObject({ source: 'org', value: false });
    expect(group(org, 'resultFrame').because).toBeUndefined();
    const sess = await view(`kind=scanner&level=session&sessionId=${session.id}`);
    expect(group(sess, 'resultFrame').because).toBeUndefined();
  });

  it('keeps the device as holder silent on its own view, and names the org above it', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('Device held');
    const device = await fixture.device(session.id, 'Device held device');
    const at = `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`;
    expect(
      (
        await fixture.call('PUT', '/settings', {
          scope: `org:${kit.org.id}`,
          values: { 'scan.acceptedCodes': ['live', 'print'] },
        })
      ).status,
    ).toBe(200);
    await run(kit.env.DB, 'UPDATE scanning_devices SET overrides = ? WHERE scanner_id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['live'] } }),
      device.id,
    ]);
    expect(group(await view(at), 'acceptedCodes').heldBy).toBeUndefined();
    await run(kit.env.DB, 'UPDATE scanning_devices SET overrides = ? WHERE scanner_id = ?', [
      JSON.stringify({ checkIn: { acceptedCodes: ['live', 'print', 'typed'] } }),
      device.id,
    ]);
    expect(group(await view(at), 'acceptedCodes').heldBy).toBe('org');
  });

  it('sends no plan or staff holder: the view feeds neither a plan nor a ceiling yet', async () => {
    const { kit } = fixture;
    const session = await fixture.parent('No plan holder');
    const device = await fixture.device(session.id, 'No plan holder device');
    const dev = await view(
      `kind=scanner&level=device&sessionId=${session.id}&deviceId=${device.id}`,
    );
    for (const g of dev.groups) expect(['plan', 'staff']).not.toContain(g.heldBy);
    const org = await view(`kind=scanner&level=org&orgId=${kit.org.id}`);
    for (const g of org.groups) expect(['plan', 'staff']).not.toContain(g.heldBy);
  });

  it('keeps a checkIn key from setup beside a different one from the session', () => {
    const groups = [{ key: 'admission' }, { key: 'acceptedCodes' }] as SettingsGroupView[];
    explainGroups(groups, 'session', {
      org: {},
      setup: { checkIn: { mode: 'ticket' } },
      session: { checkIn: { acceptedCodes: ['live'] } },
    });
    for (const g of groups) expect(g.because, g.key).not.toBe('baseline');
    const alone = [{ key: 'admission' }, { key: 'acceptedCodes' }] as SettingsGroupView[];
    explainGroups(alone, 'session', { org: {}, session: { checkIn: { acceptedCodes: ['live'] } } });
    expect(alone[0]?.because).toBe('baseline');
  });
});
