// The devices the Console customer sheet opens at device level: every paired session device that
// is not a staff scanner. Each is served with the revision the device write checks.
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { customerSettingsHandler } from './customer-settings-view.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

async function opened(role: string, settings?: Record<string, unknown>) {
  const { kit, parent, pairedAttachment } = fixtures;
  const session = await parent(`Sheet ${role} ${Math.random()}`);
  const device = await pairedAttachment(session.id, `Screen ${role} ${session.id}`, 'customer');
  await run(kit.env.DB, 'UPDATE scanners SET device_role = ?, settings = ? WHERE id = ?', [
    role,
    JSON.stringify(settings ?? {}),
    device.scannerId,
  ]);
  clearSettingsCache(kit.env.DB);
  const view = await customerSettingsHandler.view(
    kit.ctx,
    { orgId: kit.org.id },
    {
      orgId: kit.org.id,
      kind: 'customer',
      level: 'device',
      sessionId: session.id,
      deviceId: device.scannerId,
    },
  );
  const row = await scanningDeviceRow(kit.env.DB, kit.org.id, device.scannerId);
  if (!row) throw new Error('Missing session device row.');
  return { view, row };
}

describe('the device level for every device the session sheet opens as a customer screen', () => {
  it.each([
    ['a session customer screen', 'customer', undefined],
    [
      'a Duo outside customer screen',
      'customer',
      { display: { arrangement: 'operator-customer' } },
    ],
  ] as const)('%s answers with the device config revision', async (_name, role, settings) => {
    const { view, row } = await opened(role, settings);
    expect(view.kind).toBe('customer');
    expect(view.level).toBe('device');
    expect(view.revision).toBe(deviceConfigRevision(row));
  });

  it('a standalone screen with no session row is setup-only', async () => {
    const { kit } = fixtures;
    const screen = await kit.scanner({ deviceRole: 'customer' });
    const row = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scanning_devices WHERE scanner_id = ?',
      [screen.id],
    );
    expect(row?.n).toBe(0);
    const at = { orgId: kit.org.id, kind: 'customer', deviceId: screen.id } as const;
    await expect(
      customerSettingsHandler.view(kit.ctx, { orgId: kit.org.id }, { ...at, level: 'device' }),
    ).rejects.toMatchObject({ code: 'SCANNING_DEVICE_NOT_FOUND' });
    const setup = await customerSettingsHandler.view(
      kit.ctx,
      { orgId: kit.org.id },
      { ...at, level: 'setup' },
    );
    expect(setup.level).toBe('setup');
  });
});

describe('the device level refuses what is not a customer screen', () => {
  it.each(['monitor', 'kiosk', 'scan'] as const)(
    '%s is not found for the customer kind',
    async (role) => {
      await expect(opened(role)).rejects.toMatchObject({ code: 'SCANNING_DEVICE_NOT_FOUND' });
    },
  );
});
