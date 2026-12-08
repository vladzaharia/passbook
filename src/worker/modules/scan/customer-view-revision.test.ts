// The view's revision is the number the write at that level checks, so a save never shows a false conflict.
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { customerSettingsHandler } from './customer-settings-view.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import { applyScanningSessionUpdate } from './scanning-sessions.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

const revisionAt = async (query: Record<string, unknown>) => {
  const { kit } = fixtures;
  const view = await customerSettingsHandler.view(kit.ctx, { orgId: kit.org.id }, {
    kind: 'customer',
    orgId: kit.org.id,
    ...query,
  } as never);
  return view.revision;
};

describe('customer settings view revision', () => {
  it('is the stored value at each level and moves with a write there', async () => {
    const { kit, parent, child } = fixtures;
    const session = await parent('Revision session');
    const device = await child(session.id, 'Revision screen', 'customer');

    const sessionRow = async () => {
      const row = await scanningSessionRow(kit.env.DB, kit.org.id, session.id);
      if (!row) throw new Error('Missing session.');
      return row;
    };
    const deviceRow = async () => {
      const row = await scanningDeviceRow(kit.env.DB, kit.org.id, device.id);
      if (!row) throw new Error('Missing device.');
      return row;
    };
    const scannerSetupRevision = async () =>
      (
        await first<{ setup_revision: number }>(
          kit.env.DB,
          'SELECT setup_revision FROM scanners WHERE id=?',
          [device.id],
        )
      )?.setup_revision;

    const at = {
      session: () => revisionAt({ level: 'session', sessionId: session.id }),
      setup: () => revisionAt({ level: 'setup', deviceId: device.id }),
      device: () => revisionAt({ level: 'device', deviceId: device.id }),
    };

    expect(await at.session()).toBe((await sessionRow()).updated_at);
    expect(await at.setup()).toBe(await scannerSetupRevision());
    expect(await at.device()).toBe(deviceConfigRevision(await deviceRow()));

    const before = {
      session: await at.session(),
      setup: await at.setup(),
      device: await at.device(),
    };
    await run(kit.env.DB, 'UPDATE scanning_sessions SET updated_at=updated_at+7 WHERE id=?', [
      session.id,
    ]);
    await run(kit.env.DB, 'UPDATE scanners SET setup_revision=setup_revision+7 WHERE id=?', [
      device.id,
    ]);
    await run(kit.env.DB, 'UPDATE scanning_devices SET overrides=? WHERE scanner_id=?', [
      JSON.stringify({ display: { customer: { preset: 'split' } } }),
      device.id,
    ]);
    expect(await at.session()).toBe(before.session + 7);
    expect(await at.setup()).toBe(before.setup + 7);
    expect(await at.device()).not.toBe(before.device);
    expect(await at.device()).toBe(deviceConfigRevision(await deviceRow()));
  });

  it('offers the session level only what the session schema accepts', async () => {
    const { parent } = fixtures;
    const session = await parent('Fields session');
    const { kit } = fixtures;
    const view = await customerSettingsHandler.view(kit.ctx, { orgId: kit.org.id }, {
      kind: 'customer',
      orgId: kit.org.id,
      level: 'session',
      sessionId: session.id,
    } as never);
    expect(
      view.groups
        .filter((g) => g.levels.includes('session'))
        .map((g) => g.key)
        .sort(),
    ).toEqual(
      [
        'appearance',
        'brightness',
        'buddy',
        'greet',
        'refusedLine',
        'scenes',
        'showDraft',
        'showReady',
        'sound',
        'verdictWords',
        'welcome',
      ].sort(),
    );
  });

  it('a session Screen change bumps the session revision and every device setup_revision', async () => {
    const { kit, parent, child, authority } = fixtures;
    const session = await parent('Bump session');
    const device = await child(session.id, 'Bump screen', 'customer');
    const setupRev = async () =>
      (
        await first<{ setup_revision: number }>(
          kit.env.DB,
          'SELECT setup_revision FROM scanners WHERE id=?',
          [device.id],
        )
      )?.setup_revision ?? 0;
    const before = await revisionAt({ level: 'session', sessionId: session.id });
    const setupBefore = await setupRev();
    // Make sure the clock moves so updated_at differs.
    await run(kit.env.DB, 'UPDATE scanning_sessions SET updated_at=updated_at-10 WHERE id=?', [
      session.id,
    ]);
    const base = await revisionAt({ level: 'session', sessionId: session.id });
    expect(base).toBe(before - 10);
    await applyScanningSessionUpdate(
      kit.ctx,
      'admin-1',
      session.id,
      { settings: { display: { customer: { buddy: false } } } },
      authority,
    );
    const after = await revisionAt({ level: 'session', sessionId: session.id });
    expect(after).toBeGreaterThan(base);
    expect(await setupRev()).toBe(setupBefore + 1);
  });
});
