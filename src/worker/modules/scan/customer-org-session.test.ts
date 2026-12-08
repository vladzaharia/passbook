// What a customer screen runs on, by every path that serves it: GET /scan/session, the live
// socket and the console list all fill the org's default in from the same resolver.
import { describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { scannerActor, withRole } from './actor.ts';
import { orgLayerReader } from './customer-settings-layers.ts';
import { customerSettingsHandler } from './customer-settings-view.ts';
import { liveRecipient } from './live-auth.ts';
import { getScanner } from './repo-device.ts';
import { readScannerScope } from './repo-scope.ts';
import { kit, screen } from './scan-hub-test-fixtures.ts';
import { scannerView } from './scanner-views.ts';
import { buildSession } from './session.ts';
import { proofedScanActor } from './test-kit.ts';

const ORG_VALUES: Record<string, unknown> = {
  'screen.customer.preset': 'split',
  'screen.customer.readerEdge': 'left',
  'screen.customer.modules': [{ kind: 'hours', on: true, position: 'auto' }],
  'screen.customer.buddy': false,
  'screen.customer.scenes': 'idle',
  'screen.customer.sound': true,
  'screen.customer.appearance': 'light',
};

async function setOrg(values: Record<string, unknown>) {
  await run(kit.env.DB, 'DELETE FROM settings WHERE scope = ?', [`org:${kit.org.id}`]);
  for (const [key, value] of Object.entries(values))
    await run(
      kit.env.DB,
      'INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)',
      [`org:${kit.org.id}`, key, JSON.stringify(value)],
    );
  clearSettingsCache(kit.env.DB);
}

async function actorOf(id: string) {
  const row = await getScanner(kit.env.DB, id);
  if (!row) throw new Error('Missing device.');
  const scope = await readScannerScope(kit.env.DB, row, row.staffId);
  return proofedScanActor(
    kit.ctx,
    withRole(scannerActor(kit.ctx, row, row.mode, 'cookie', scope), null),
  );
}

/** The `settings` the device is served by GET /scan/session. */
async function sessionSettings(id: string, flag?: string) {
  const ctx = {
    ...kit.ctx,
    env: { ...kit.ctx.env, SCREEN_SCENES_ENABLED: flag },
  } as typeof kit.ctx;
  const session = await buildSession(ctx, await actorOf(id));
  return session.scanner?.settings as Record<string, any>;
}

const customerOf = (settings: Record<string, any> | undefined) =>
  settings?.display?.customer as Record<string, unknown> | undefined;

describe('GET /scan/session for a customer screen', () => {
  it('carries every org default the screen does not set, and its own value wins', async () => {
    await setOrg(ORG_VALUES);
    const bare = await screen('customer', []);
    const own = await screen('customer', [], false, {
      display: { customer: { readerEdge: 'top', buddy: true } },
    });
    expect(customerOf(await sessionSettings(bare.id))).toMatchObject({
      preset: 'split',
      readerEdge: 'left',
      modules: [{ kind: 'hours', on: true, position: 'auto' }],
      buddy: false,
      scenes: 'idle',
    });
    const shown = await sessionSettings(bare.id);
    expect(shown).toMatchObject({ sound: true, appearance: 'light' });
    expect(customerOf(await sessionSettings(own.id))).toMatchObject({
      preset: 'split',
      readerEdge: 'top',
      buddy: true,
    });
  });

  it("another isolate's write is served on the next session read, not after the cache expires", async () => {
    await setOrg(ORG_VALUES);
    const device = await screen('customer', []);
    expect(customerOf(await sessionSettings(device.id))?.preset).toBe('split');
    // The write lands from another isolate: this one's cache is not cleared.
    await run(kit.env.DB, 'UPDATE settings SET value = ? WHERE scope = ? AND key = ?', [
      JSON.stringify('line'),
      `org:${kit.org.id}`,
      'screen.customer.preset',
    ]);
    expect(customerOf(await sessionSettings(device.id))?.preset).toBe('line');
  });

  it('SCREEN_SCENES_ENABLED "0" turns scenes off, unset or "1" leaves them', async () => {
    await setOrg(ORG_VALUES);
    const device = await screen('customer', []);
    expect(customerOf(await sessionSettings(device.id))?.scenes).toBe('idle');
    expect(customerOf(await sessionSettings(device.id, '1'))?.scenes).toBe('idle');
    expect(customerOf(await sessionSettings(device.id, '0'))?.scenes).toBe('off');
  });

  it('a scanning device is served its own settings, unchanged', async () => {
    await setOrg(ORG_VALUES);
    const scanner = await kit.scanner({ settings: { staffSignIn: false } });
    const shown = await sessionSettings(scanner.id);
    expect(customerOf(shown)).toBeUndefined();
    expect(shown.sound).toBeUndefined();
  });

  it('a screen the arrangement makes a customer screen gets the default too', async () => {
    await setOrg(ORG_VALUES);
    const scanner = await kit.scanner({
      settings: { display: { arrangement: 'operator-customer' } },
    });
    expect(customerOf(await sessionSettings(scanner.id))).toMatchObject({ preset: 'split' });
  });
});

describe('the same screen by every path', () => {
  it('the session, the live socket and the console list agree', async () => {
    await setOrg(ORG_VALUES);
    const device = await screen('customer', [], false, {
      display: { customer: { dwell: { okMs: 4000 } } },
    });
    const live = await liveRecipient(kit.ctx, device.attachment);
    const list = (await scannerView(kit.ctx, device.id)).settings as Record<string, any>;
    const session = await sessionSettings(device.id);
    for (const settings of [live?.actor.settings as Record<string, any>, list]) {
      expect(customerOf(settings)).toEqual(customerOf(session));
      expect(settings.sound).toBe(session.sound);
      expect(settings.appearance).toBe(session.appearance);
    }
    expect(customerOf(session)).toMatchObject({ dwell: { okMs: 4000 }, preset: 'split' });
  });

  it("another isolate's write reaches a live customer recipient, alone or in a publish", async () => {
    await setOrg(ORG_VALUES);
    const device = await screen('customer', []);
    expect(
      customerOf((await liveRecipient(kit.ctx, device.attachment))?.actor.settings)?.preset,
    ).toBe('split');
    // The write lands from another isolate: this hub isolate's cache is not cleared.
    await run(kit.env.DB, 'UPDATE settings SET value = ? WHERE scope = ? AND key = ?', [
      JSON.stringify('line'),
      `org:${kit.org.id}`,
      'screen.customer.preset',
    ]);
    const alone = await liveRecipient(kit.ctx, device.attachment);
    expect(customerOf(alone?.actor.settings)?.preset).toBe('line');
    await run(kit.env.DB, 'UPDATE settings SET value = ? WHERE scope = ? AND key = ?', [
      JSON.stringify('strip'),
      `org:${kit.org.id}`,
      'screen.customer.preset',
    ]);
    const published = await liveRecipient(kit.ctx, device.attachment, orgLayerReader(kit.ctx));
    expect(customerOf(published?.actor.settings)?.preset).toBe('strip');
  });

  it('with the kill switch on, all three read scenes off', async () => {
    await setOrg(ORG_VALUES);
    const device = await screen('customer', []);
    const ctx = {
      ...kit.ctx,
      env: { ...kit.ctx.env, SCREEN_SCENES_ENABLED: '0' },
    } as typeof kit.ctx;
    const live = await liveRecipient(ctx, device.attachment);
    const list = (await scannerView(ctx, device.id)).settings as Record<string, any>;
    expect(customerOf(live?.actor.settings as Record<string, any>)?.scenes).toBe('off');
    expect(customerOf(list)?.scenes).toBe('off');
    expect(customerOf(await sessionSettings(device.id, '0'))?.scenes).toBe('off');
  });
});

describe('Buddy and scenes live in one place', () => {
  it('what the view shows for a screen is what the screen is served', async () => {
    await setOrg(ORG_VALUES);
    const device = await kit.scanner({
      deviceRole: 'customer',
      kind: 'display',
      settings: { display: { customer: { buddy: true, scenes: 'lively' } } },
    });
    const view = await customerSettingsHandler.view(
      kit.ctx,
      { orgId: kit.org.id },
      { orgId: kit.org.id, kind: 'customer', level: 'setup', deviceId: device.id },
    );
    const group = (key: string) => view.groups.find((g) => g.key === key);
    expect(group('buddy')).toMatchObject({ value: true, source: 'setup' });
    expect(group('scenes')).toMatchObject({ value: 'lively', source: 'setup' });
    const served = customerOf(await sessionSettings(device.id));
    expect(served).toMatchObject({ buddy: true, scenes: 'lively' });
    const list = customerOf((await scannerView(kit.ctx, device.id)).settings as never);
    expect(list).toMatchObject({ buddy: true, scenes: 'lively' });
  });
});

describe('the setup revision', () => {
  it('is the scanner row setup_revision, and moves with a setup write', async () => {
    const device = await kit.scanner({ deviceRole: 'customer', kind: 'display' });
    const revision = async () =>
      (
        await customerSettingsHandler.view(
          kit.ctx,
          { orgId: kit.org.id },
          { orgId: kit.org.id, kind: 'customer', level: 'setup', deviceId: device.id },
        )
      ).revision;
    const stamp = async () =>
      (
        await first<{ setup_revision: number }>(
          kit.env.DB,
          'SELECT setup_revision FROM scanners WHERE id = ?',
          [device.id],
        )
      )?.setup_revision;
    const before = await revision();
    expect(before).toBe(await stamp());
    await run(kit.env.DB, 'UPDATE scanners SET setup_revision = ? WHERE id = ?', [
      before + 5000,
      device.id,
    ]);
    expect(await revision()).toBe(before + 5000);
    expect(await revision()).toBe(await stamp());
  });
});

describe('the console list', () => {
  it('serves org defaults to a device that is a customer screen through its arrangement', async () => {
    await setOrg(ORG_VALUES);
    const arranged = await kit.scanner({
      deviceRole: 'scan',
      settings: { display: { arrangement: 'operator-customer' } },
    });
    const plain = await kit.scanner({ deviceRole: 'scan' });
    expect(customerOf((await scannerView(kit.ctx, arranged.id)).settings as never)).toMatchObject({
      preset: 'split',
    });
    expect(customerOf((await scannerView(kit.ctx, plain.id)).settings as never)).toBeUndefined();
  });
});

describe('org reads', () => {
  const orgReads = (spy: ReturnType<typeof vi.spyOn>) =>
    spy.mock.calls.filter((call: unknown[]) => /FROM settings\b/i.test(String(call[0]))).length;

  it('one reader reads an org once however many screens ask', async () => {
    await setOrg(ORG_VALUES);
    const spy = vi.spyOn(kit.env.DB, 'prepare');
    const readOrg = orgLayerReader(kit.ctx);
    await Promise.all([readOrg(kit.org.id), readOrg(kit.org.id), readOrg(kit.org.id)]);
    expect(orgReads(spy)).toBe(1);
    spy.mockRestore();
  });

  it('a publish to several screens reads the org layer once', async () => {
    await setOrg(ORG_VALUES);
    const screens = await Promise.all([
      screen('customer', []),
      screen('customer', []),
      screen('customer', []),
    ]);
    const spy = vi.spyOn(kit.env.DB, 'prepare');
    const readOrg = orgLayerReader(kit.ctx);
    for (const device of screens) await liveRecipient(kit.ctx, device.attachment, readOrg);
    expect(orgReads(spy)).toBe(1);
    spy.mockRestore();
  });
});
