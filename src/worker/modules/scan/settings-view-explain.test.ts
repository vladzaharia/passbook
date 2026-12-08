import { beforeAll, describe, expect, it } from 'vitest';
import {
  type SettingsGroupView,
  type SettingsView,
  SettingsViewSchema,
} from '../../../shared/contracts/scan-settings-view.ts';
import { run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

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
});
