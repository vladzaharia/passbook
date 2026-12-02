import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';
import { cloneSuspected } from './program-recover.ts';
import { bindRights } from './program-relay.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./program-relay.ts', async (orig) => {
  const m = await orig<typeof import('./program-relay.ts')>();
  return { ...m, scannerProgramAuthority: vi.fn(m.scannerProgramAuthority) };
});

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});

const MIN = 60_000;
const step = { responses: ['00'.repeat(16)] };

/** Runs `fn` with the device relay flag at `value` (undefined: unset), then puts it back. */
async function withFlag(value: string | undefined, fn: () => Promise<void>) {
  const env = h.f.kit.env as { DEVICE_PROGRAM_RELAY_ENABLED?: string };
  if (value === undefined) delete env.DEVICE_PROGRAM_RELAY_ENABLED;
  else env.DEVICE_PROGRAM_RELAY_ENABLED = value;
  try {
    await fn();
  } finally {
    env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
  }
}

describe('first keying never runs on a device', () => {
  it('with the flag unset, a native Staff device with a Manager and a fresh report is granted, then refused', async () => {
    await withFlag(undefined, async () => {
      const d = await h.device({ report: 'ios' });
      const before = await h.programCount();
      const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb'));
      expect(await h.granted()).toMatchObject({ manager: true, relay: { platform: 'ios' } });
      await h.refuses(r, 'blank');
      expect(await h.programCount()).toBe(before);
    });
  });

  it('with the flag off, the device is refused before anything else, native report or not', async () => {
    await withFlag('0', async () => {
      for (const report of ['ios', 'android'] as const) {
        const d = await h.device({ report });
        await h.refuses(
          await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb')),
          'flag_off',
        );
        expect(await h.granted()).toBeUndefined();
      }
    });
  });
});

describe('a report that has gone stale', () => {
  it('is refused past 15 minutes and accepted inside them', async () => {
    const old = await h.device({ reportAgeMs: 16 * MIN });
    await h.refuses(await h.start(old.scanner.headers, await h.hello(h.sim(), 'usb')), 'report');
    const fresh = await h.device({ reportAgeMs: 14 * MIN });
    await h.start(fresh.scanner.headers, await h.hello(h.sim(), 'usb'));
    expect(await h.granted()).toMatchObject({ relay: { platform: 'android' } });
  });

  it('is refused when it was made in the other mode', async () => {
    const d = await h.device();
    await h.report(d.scanner.id, 'android', 0, 'test');
    await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb')), 'report');
  });
});

describe('an admin', () => {
  const adminHeaders = () => ({ ...h.f.kit.admin(), 'x-passbook-scan-admin': '1' });
  const managed = async (platform: 'ios' | 'browser', userId = 'admin-1') => {
    const d = await h.device({ staff: null, report: platform });
    await run(
      h.db(),
      `INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id)
       VALUES (?, ?, 'live', 1, ?)`,
      [d.scanner.id, h.f.kit.org.id, userId],
    );
    return d;
  };
  const body = async (d: { scanner: { id: string } }) => ({
    ...(await h.hello(h.sim(), 'usb')),
    scope: { ...h.scope, setupId: d.scanner.id },
  });

  it('with only the header and no device is refused, even when an app device reported earlier', async () => {
    await h.device({ staff: null, report: 'ios' });
    await h.refuses(
      await h.start(adminHeaders(), { ...(await h.hello(h.sim(), 'usb')), scope: h.scope }),
      'device',
    );
  });

  it("through a managed setup is granted on that device's own report, as a user, and not a Manager", async () => {
    const d = await managed('ios');
    const before = await h.programCount();
    const r = await h.start(adminHeaders(), await body(d));
    expect(await h.granted()).toMatchObject({
      actor: { type: 'scanner', id: d.scanner.id, userId: 'admin-1' },
      relay: { platform: 'ios', transport: 'usb' },
      manager: false,
    });
    await h.refuses(r, 'blank');
    expect(await h.programCount()).toBe(before);
  });

  it('through a managed setup whose device reported a browser is refused', async () => {
    const d = await managed('browser');
    await h.refuses(await h.start(adminHeaders(), await body(d)), 'report');
  });

  it("through another admin's setup is refused and starts nothing", async () => {
    const other = await makeUser(h.f.kit.fx);
    const d = await managed('ios', other.id);
    const before = await h.programCount();
    const r = await h.start(adminHeaders(), await body(d));
    expect(r.status, await r.clone().text()).toBe(403);
    expect(await h.granted()).toBeUndefined();
    expect(await h.programCount()).toBe(before);
  });
});

describe('a hold started by a key', () => {
  const stateOf = async (id: string) =>
    (
      await first<{ state: string }>(h.db(), 'SELECT state FROM nfc_tag_programs WHERE id = ?', [
        id,
      ])
    )?.state;

  it('is refused to a staff member demoted below Manager', async () => {
    const id = await h.started();
    const d = await h.device();
    await run(h.db(), "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [d.staff?.id ?? '']);
    await h.refuses(
      await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/auth`, step),
      'staff',
    );
    expect(await stateOf(id)).toBe('started');
  });

  it('is refused to a Manager who was disabled', async () => {
    const id = await h.started();
    const d = await h.device();
    await run(h.db(), 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      h.f.kit.clock.now(),
      d.staff?.id ?? '',
    ]);
    await h.refuses(
      await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/auth`, step),
      'staff',
    );
    expect(await stateOf(id)).toBe('started');
  });
});

describe('open programs', () => {
  it('an org key may hold three; the fourth start is rate limited', async () => {
    const k = await h.key();
    for (let n = 0; n < 3; n++)
      expect((await h.call(k.headers, '/tag-programs', await h.hello(h.sim(), 'usb'))).status).toBe(
        200,
      );
    const r = await h.call(k.headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(r.status, await r.clone().text()).toBe(429);
    expect((await h.problem(r)).code).toBe('TAG_PROGRAM_RATE_LIMITED');
    const other = await h.key();
    expect(
      (await h.call(other.headers, '/tag-programs', await h.hello(h.sim(), 'usb'))).status,
    ).toBe(200);
  });
});

describe('what a relayed hold may bind', () => {
  const actor = (over: Partial<ScanActor>, tags?: object) =>
    ({
      principal: 'scanner',
      scanner: { id: 's1' },
      role: 'manager',
      settings: { tags },
      ...over,
    }) as unknown as ScanActor;

  it('follows the scanner tag settings', () => {
    expect(bindRights(actor({}))).toEqual({ assign: true, assignAll: true });
    expect(bindRights(actor({}, { assign: 'never', assignAll: 'manager' }))).toEqual({
      assign: false,
      assignAll: false,
    });
    expect(bindRights(actor({}, { assign: 'desk', assignAll: 'never' }))).toEqual({
      assign: true,
      assignAll: false,
    });
  });

  it('is nothing for an admin', () => {
    expect(bindRights(actor({ principal: 'admin' }))).toEqual({ assign: false, assignAll: false });
  });
});

describe('the clone check reads each key slot', () => {
  const slots = (...v: number[]) => v.map((n) => Uint8Array.of(n));

  it('trips on all factory and on a changed slot behind a factory one', () => {
    expect(cloneSuspected(slots(0, 0, 0, 0))).toBe(true);
    expect(cloneSuspected(slots(0, 0, 3, 0))).toBe(true);
    expect(cloneSuspected(slots(0, 3, 3, 3))).toBe(true);
  });

  it('passes a genuine tear: a changed prefix and a factory rest', () => {
    expect(cloneSuspected(slots(3, 0, 0, 0))).toBe(false);
    expect(cloneSuspected(slots(3, 3, 0, 0))).toBe(false);
    expect(cloneSuspected(slots(3, 3, 3, 3))).toBe(false);
  });
});
