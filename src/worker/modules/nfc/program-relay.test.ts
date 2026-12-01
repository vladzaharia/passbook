import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeScanner, makeScanStaff } from '../../../../test/helpers/index.ts';
import { all } from '../../platform/db.ts';
import { DEFAULT_SETTINGS } from '../scan/dto-console.ts';
import { workspace } from '../scan/repo-session-activity-authority-test-fixtures.ts';
import { programTag } from './ntag424/sim/program.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});
afterEach(() => vi.restoreAllMocks());

describe('a Manager on the phone app', () => {
  it('starts over a built-in reader; the audit carries the relay and the staff member', async () => {
    const d = await h.device({ report: 'ios' });
    const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin'));
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await h.programAudit();
    expect(row).toMatchObject({ actor_type: 'scanner', actor_id: d.scanner.id });
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
      relay: { platform: 'ios', transport: 'builtin' },
      staffId: d.staff?.id,
    });
  });

  it('the later calls of the hold audit the transport it started with', async () => {
    const d = await h.device();
    const id = await h.started(d, 'usb');
    const next = await h.f.kit.post(d.scanner.headers, `/tag-programs/${id}/abort`, {
      responses: [],
      why: 'cancelled',
    });
    expect(next.status, await next.clone().text()).toBe(200);
    const [row] = await h.programAudit('nfc_tag.program_failed');
    expect(JSON.parse(row?.detail ?? '{}').relay).toEqual({
      platform: 'android',
      transport: 'usb',
    });
  });
});

describe('the relay is refused', () => {
  it('on a browser report and with no report', async () => {
    for (const report of ['browser', null] as const) {
      const d = await h.device({ report });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')));
    }
  });

  it('over a transport that may not program, or none', async () => {
    const d = await h.device();
    for (const transport of ['web-bluetooth', 'keyboard', 'bluetooth', undefined])
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), transport)));
  });

  it('for a staff member who is not a Manager, and for a device with nobody signed in', async () => {
    for (const staff of ['desk', null] as const) {
      const d = await h.device({ staff });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')));
    }
  });

  it('on a kiosk, a monitor and a customer screen', async () => {
    for (const role of ['kiosk', 'monitor', 'customer'] as const) {
      const d = await h.device({ role, staff: null });
      await h.refuses(await h.start(d.scanner.headers, await h.hello(h.sim(), 'builtin')));
    }
  });

  it('before any program row, and logs the code once with nothing of the tag', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = (await all(h.db(), 'SELECT id FROM nfc_tag_programs')).length;
    const d = await h.device({ report: 'browser' });
    const body = await h.hello(h.sim(), 'builtin');
    await h.refuses(await h.start(d.scanner.headers, body));
    expect((await all(h.db(), 'SELECT id FROM nfc_tag_programs')).length).toBe(before);
    const lines = warn.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.includes('nfc.program.relay_refused'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('TAG_PROGRAM_RELAY');
    for (const secret of [body.uid, body.sig, body.auth1, body.version])
      expect(lines[0]).not.toContain(secret);
  });
});

describe('an nfc:keys key of the org', () => {
  const key = (scopes = ['nfc:keys'], over: Parameters<typeof makeApiKey>[1] = {}) =>
    makeApiKey(h.f.kit.fx, {
      orgId: h.f.kit.org.id,
      scopes,
      mode: 'live',
      expiresAt: h.f.kit.clock.now() + 30 * 86_400_000,
      ...over,
    });
  const call = (headers: Record<string, string>, path: string, body: unknown) =>
    Promise.resolve(
      h.app.request(
        `https://wallet.test/api/v1/nfc${path}`,
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        h.f.kit.env,
      ),
    );

  it('drives the org reader; the audit says api', async () => {
    const k = await key();
    const r = await call(k.headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await h.programAudit();
    expect(row).toMatchObject({ actor_type: 'api_key' });
    expect(await h.relayOf()).toEqual({ platform: 'api', transport: 'usb' });
  });

  it('works with the device relay off', async () => {
    h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '0';
    try {
      const r = await call((await key()).headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
      expect(r.status, await r.clone().text()).toBe(200);
    } finally {
      h.f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
    }
  });

  it('is refused over a transport that may not program', async () => {
    await h.refuses(await call((await key()).headers, '/tag-programs', await h.hello(h.sim())));
  });

  it('is refused without the scope', async () => {
    const k = await key(['nfc:read']);
    expect((await call(k.headers, '/tag-programs', await h.hello(h.sim(), 'usb'))).status).toBe(
      403,
    );
  });

  it("is refused alike in test mode, and finds nothing of another org's program", async () => {
    const d = await h.device();
    const id = await h.started(d);
    const other = await h.f.org();
    const foreign = await makeApiKey(h.f.kit.fx, {
      orgId: other.org.id,
      scopes: ['nfc:keys'],
      mode: 'live',
      expiresAt: h.f.kit.clock.now() + 86_400_000,
    });
    const step = { responses: ['00'.repeat(16)] };
    expect((await call(foreign.headers, `/tag-programs/${id}/auth`, step)).status).toBe(404);
    const test = await key(['nfc:keys'], { mode: 'test' });
    await h.refuses(await call(test.headers, '/tag-programs', await h.hello(h.sim(), 'usb')));
  });

  it("finds nothing of another org's device, even one with a native report", async () => {
    const d = await h.device();
    const id = await h.started(d);
    const other = await h.f.org();
    const staff = await makeScanStaff(h.f.kit.fx, { orgId: other.org.id, role: 'manager' });
    const foreign = await makeScanner(h.f.kit.fx, {
      orgId: other.org.id,
      staffId: staff.id,
      settings: { staffSignIn: true },
    });
    await workspace(h.f.kit, foreign, null, { ...DEFAULT_SETTINGS, staffSignIn: true });
    await h.report(foreign.id, 'android');
    const r = await h.f.kit.post(foreign.headers, `/tag-programs/${id}/abort`, {
      responses: [],
      why: 'cancelled',
    });
    expect(r.status, await r.clone().text()).toBe(404);
    expect((await h.problem(r)).code).toBe('TAG_NOT_FOUND');
  });
});

describe('a tag started elsewhere', () => {
  it('another scanner is told to finish on the original one', async () => {
    const tag = h.sim();
    const a = await h.f.authority({ scannerId: 'orig-a' });
    tag.tearAt(12, 'after');
    await expect(programTag(h.f.sendOf(tag), h.f.port(a))).rejects.toMatchObject({
      name: 'TagLostError',
    });
    tag.reattach();
    h.f.kit.clock.advance(61_000);
    const other = await h.f.authority({ scannerId: 'orig-b' });
    await expect(programTag(h.f.sendOf(tag), h.f.port(other))).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
      message: 'Finish on the original scanner.',
    });
  });
});
