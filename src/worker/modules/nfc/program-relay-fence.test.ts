import { beforeAll, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';
import { cloneSuspected } from './program-recover.ts';
import { bindRights } from './program-relay.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});

const MIN = 60_000;

describe('with the device relay off', () => {
  it('a Manager on a fresh native report is refused, the same 403 as any other refusal', async () => {
    h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '0';
    try {
      const d = await h.device({ report: 'ios' });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb')));
    } finally {
      h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
    }
  });
});

describe('a browser device that reports itself as the app', () => {
  // The report is the client's claim. With the relay on, vouching for it is the attested relay's job; until
  // then the whole device path stays off.
  it('is refused while the relay is off, whatever it reports', async () => {
    h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '0';
    try {
      const d = await h.device({ report: 'android' });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')));
    } finally {
      h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
    }
  });
});

describe('a report that has gone stale', () => {
  it('is refused past 15 minutes and accepted inside them', async () => {
    const old = await h.device({ reportAgeMs: 16 * MIN });
    await h.refuses(await h.start(old.scanner.headers, await h.hello(h.sim(), 'usb')));
    const fresh = await h.device({ reportAgeMs: 14 * MIN });
    expect((await h.start(fresh.scanner.headers, await h.hello(h.sim(), 'usb'))).status).toBe(200);
  });

  it('is refused when it was made in the other mode', async () => {
    const d = await h.device();
    await h.report(d.scanner.id, 'android', 0, 'test');
    await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb')));
  });
});

describe('an admin', () => {
  const adminHeaders = () => ({ ...h.f.kit.admin(), 'x-passbook-scan-admin': '1' });
  const managed = async (platform: 'ios' | 'browser') => {
    const d = await h.device({ staff: null, report: platform });
    await run(
      h.db(),
      `INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id)
       VALUES (?, ?, 'live', 1, 'admin-1')`,
      [d.scanner.id, h.f.kit.org.id],
    );
    return d;
  };

  it('with only the header and no device is refused, even when an app device reported earlier', async () => {
    await h.device({ staff: null, report: 'ios' });
    await h.refuses(
      await h.start(adminHeaders(), { ...(await h.hello(h.sim(), 'usb')), scope: h.scope }),
    );
  });

  it("through a managed setup starts on that device's own report; the audit names the admin", async () => {
    const d = await managed('ios');
    const r = await h.start(adminHeaders(), {
      ...(await h.hello(h.sim(), 'usb')),
      scope: { ...h.scope, setupId: d.scanner.id },
    });
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await h.programAudit();
    expect(row).toMatchObject({ actor_type: 'scanner', actor_id: d.scanner.id });
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
      userId: 'admin-1',
      relay: { platform: 'ios', transport: 'usb' },
    });
  });

  it('through a managed setup whose device reported a browser is refused', async () => {
    const d = await managed('browser');
    await h.refuses(
      await h.start(adminHeaders(), {
        ...(await h.hello(h.sim(), 'usb')),
        scope: { ...h.scope, setupId: d.scanner.id },
      }),
    );
  });
});

describe('a hold in flight', () => {
  const step = { responses: ['00'.repeat(16)] };

  const stateOf = async (id: string) =>
    (
      await first<{ state: string }>(h.db(), 'SELECT state FROM nfc_tag_programs WHERE id = ?', [
        id,
      ])
    )?.state;

  it('is refused to a staff member demoted below Manager after the start', async () => {
    const d = await h.device();
    const id = await h.started(d);
    await run(h.db(), "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [d.staff?.id ?? '']);
    await h.refuses(await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/auth`, step));
    expect(await stateOf(id)).toBe('started');
  });

  it('is refused to a Manager who was disabled after the start', async () => {
    const d = await h.device();
    const id = await h.started(d);
    await run(h.db(), 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      h.f.kit.clock.now(),
      d.staff?.id ?? '',
    ]);
    const r = await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/auth`, step);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(await stateOf(id)).toBe('started');
  });

  it('is not continued by a second device of the same org', async () => {
    const a = await h.device();
    const id = await h.started(a);
    const b = await h.device();
    const r = await h.f.kit.post(b.scanner.headers, `/tag-programs/${id}/auth`, step);
    expect(r.status, await r.clone().text()).toBe(404);
    expect((await h.problem(r)).code).toBe('TAG_NOT_FOUND');
  });
});

describe('open programs', () => {
  it('a device may hold three; the fourth start is rate limited', async () => {
    const d = await h.device();
    for (let n = 0; n < 3; n++) await h.started(d);
    const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb'));
    expect(r.status, await r.clone().text()).toBe(429);
    expect((await h.problem(r)).code).toBe('TAG_PROGRAM_RATE_LIMITED');
    const other = await h.device();
    expect((await h.start(other.scanner.headers, await h.hello(h.sim(), 'usb'))).status).toBe(200);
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
