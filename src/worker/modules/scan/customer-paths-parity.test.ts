// One customer screen in a session, read three ways: the settings view at device level, GET
// /scan/session and the live socket resolve the same words, modules, buddy and timing.
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { scannerActor, withRole } from './actor.ts';
import { orgLayer } from './customer-settings-layers.ts';
import { screenWithOrgDefaults } from './customer-settings-resolve.ts';
import { customerSettingsHandler } from './customer-settings-view.ts';
import { liveRecipient } from './live-auth.ts';
import { liveRowFor } from './live-render.ts';
import { getScanner } from './repo-device.ts';
import { readScannerScope } from './repo-scope.ts';
import { bindScanningSession } from './scanning-workspace.ts';
import { buildSession } from './session.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';
import { proofedScanActor } from './test-kit.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
  const { kit } = fixtures;
  const rows: Record<string, unknown> = {
    'screen.customer.verdict': { slots: { in: { word: 'Org in' }, hold: { word: 'Org hold' } } },
    'screen.customer.buddy': false,
    'screen.customer.modules': [{ kind: 'hours', on: true, position: 'auto' }],
    'screen.customer.sound': true,
    'screen.customer.appearance': 'light',
  };
  for (const [key, value] of Object.entries(rows))
    await run(
      kit.env.DB,
      'INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)',
      [`org:${kit.org.id}`, key, JSON.stringify(value)],
    );
  clearSettingsCache(kit.env.DB);
});

async function sessionWith(words: Record<string, string>) {
  const { kit, parent } = fixtures;
  const session = await parent(`Parity ${Math.random()}`);
  const stored = await first<{ settings: string }>(
    kit.env.DB,
    'SELECT settings FROM scanning_sessions WHERE id=?',
    [session.id],
  );
  await run(kit.env.DB, 'UPDATE scanning_sessions SET settings=? WHERE id=?', [
    JSON.stringify({ ...JSON.parse(stored?.settings ?? '{}'), customer: { verdict: { words } } }),
    session.id,
  ]);
  return session;
}

async function servedTo(deviceId: string) {
  const { kit } = fixtures;
  const row = await getScanner(kit.env.DB, deviceId);
  if (!row) throw new Error('Missing device.');
  const scope = await readScannerScope(kit.env.DB, row, row.staffId);
  const actor = withRole(scannerActor(kit.ctx, row, row.mode, 'cookie', scope), null);
  await bindScanningSession(kit.ctx, actor);
  const served = await buildSession(kit.ctx, await proofedScanActor(kit.ctx, actor));
  return served.scanner?.settings as Record<string, any>;
}

describe('a customer screen in a session, by every path', () => {
  it('the live band, GET /scan/session and the view show the session word, not the org word', async () => {
    const { kit, child, pairedAttachment, withSourceProof, row } = fixtures;
    const session = await sessionWith({ in: 'Session in' });
    const attachment = await pairedAttachment(
      session.id,
      `Parity screen ${session.id}`,
      'customer',
      {
        display: { customer: { dwell: { okMs: 4000 } } },
      },
    );
    const source = await child(session.id, `Parity scanner ${session.id}`);
    const recipient = await liveRecipient(kit.ctx, attachment);
    if (!recipient) throw new Error('Missing customer recipient.');
    const ok = await withSourceProof({ ...row(source.id), kind: 'ok', direction: 'in' });
    const band = (await liveRowFor(kit.ctx, recipient, ok))?.customer?.band.headline;

    const served = await servedTo(attachment.scannerId);
    const view = await customerSettingsHandler.view(
      kit.ctx,
      { orgId: kit.org.id },
      {
        orgId: kit.org.id,
        kind: 'customer',
        level: 'device',
        sessionId: session.id,
        deviceId: attachment.scannerId,
      },
    );
    // The sheet keeps the session's words in their own group; the screen's word slots are filled from it.
    const sessionWords = view.groups.find((g) => g.key === 'verdictWords')?.value;
    const live = recipient.actor.settings as Record<string, any>;

    expect(band).toBe('Session in');
    expect(served.display.customer.verdict.slots.in.word).toBe('Session in');
    expect(sessionWords).toMatchObject({ in: 'Session in' });
    for (const settings of [served, live]) {
      expect(settings.display.customer.verdict.slots.hold.word).toBe('Org hold');
      expect(settings.display.customer.buddy).toBe(false);
      expect(settings.display.customer.modules).toEqual([
        { kind: 'hours', on: true, position: 'auto' },
      ]);
      expect(settings.display.customer.dwell).toEqual({ okMs: 4000 });
    }
    expect(view.groups.find((g) => g.key === 'buddy')?.value).toBe(false);
    expect(view.groups.find((g) => g.key === 'dwell')?.value).toEqual({ okMs: 4000 });
  });
});

describe('a Duo staff screen', () => {
  it('takes the org display keys but not the org sound or appearance, on the session and the view', async () => {
    const { kit, pairedAttachment } = fixtures;
    const session = await sessionWith({});
    const device = await pairedAttachment(session.id, `Duo ${session.id}`, 'customer', {
      display: { arrangement: 'operator-customer' },
    });
    await run(kit.env.DB, "UPDATE scanners SET device_role = 'scan' WHERE id = ?", [
      device.scannerId,
    ]);
    clearSettingsCache(kit.env.DB);
    const served = await servedTo(device.scannerId);
    expect(served.display.customer.buddy).toBe(false);
    expect(served.sound).toBeUndefined();
    expect(served.appearance).toBeUndefined();
    // The live socket resolves with the same call and the device's role.
    const org = await orgLayer(kit.ctx, kit.org.id);
    const live = screenWithOrgDefaults(
      kit.ctx,
      kit.org.id,
      {} as never,
      '{}',
      org,
      'scan',
    ) as Record<string, any>;
    expect(live.display.customer.buddy).toBe(false);
    expect(live.sound).toBeUndefined();
    expect(live.appearance).toBeUndefined();
  });
});

describe('the view for a screen that is a customer screen by arrangement', () => {
  it('answers instead of not found', async () => {
    const { kit } = fixtures;
    const device = await kit.scanner({
      deviceRole: 'scan',
      settings: { display: { arrangement: 'operator-customer' } },
    });
    const view = await customerSettingsHandler.view(
      kit.ctx,
      { orgId: kit.org.id },
      { orgId: kit.org.id, kind: 'customer', level: 'setup', deviceId: device.id },
    );
    expect(view.kind).toBe('customer');
    await expect(
      customerSettingsHandler.view(
        kit.ctx,
        { orgId: kit.org.id },
        {
          orgId: kit.org.id,
          kind: 'customer',
          level: 'setup',
          deviceId: (await kit.scanner({ deviceRole: 'scan' })).id,
        },
      ),
    ).rejects.toMatchObject({ code: 'SCANNING_DEVICE_NOT_FOUND' });
  });
});
