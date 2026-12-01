import { beforeAll, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeScanner, makeScanStaff } from '../../../../test/helpers/index.ts';
import { TagProgramStartSchema } from '../../../shared/contracts/nfc-tag-programs.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { DEFAULT_SETTINGS } from '../scan/dto-console.ts';
import { workspace } from '../scan/repo-session-activity-authority-test-fixtures.ts';
import { INS, native, selectNdefApp, splitResponse } from './ntag424/apdu.ts';
import { authFirstApdu } from './ntag424/ev2.ts';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { programTag } from './ntag424/sim/program.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { type ProgramFixture, programFixture } from './program-test-fixtures.ts';
import { bytesToHex } from './sun.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

const REPORT = {
  width: 800,
  height: 1200,
  touch: true,
  camera: 'available',
  keyboard: false,
  nativeBarcode: true,
  surfaces: ['phone'],
  preferred: 'phone',
};
const NATIVE = {
  appVersion: '1.0',
  camera: { available: true, permission: 'granted' },
  keyboard: { supported: true, connected: null, connectionObservable: false },
  nfc: { available: true, reading: true, formats: ['ndef', 'tag-uid'] },
  vas: { deviceSupported: false, available: false, reader: 'none', reason: '' },
  externalReader: { mode: 'unknown', connected: null },
  customerDisplay: { supported: false, available: false, active: false },
};
const SCOPE = { orgId: '', timeZone: 'UTC' };
const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;

let f: ProgramFixture;
let tpl: string;
let seq = 0;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  f = await programFixture();
  tpl = await f.kit.scanTemplate('Relay card', { actions: [CHECK_IN] });
  SCOPE.orgId = f.kit.org.id;
  app = createApp({ stores: (env) => createAuthStores(env, f.kit.clock), clock: f.kit.clock });
});
const db = () => f.kit.env.DB;
const sim = () =>
  new Ntag424Sim({
    isoInSession: 'refuse',
    uid: Uint8Array.from([0x04, 0x65, 0, 0, 0, (++seq >> 8) & 255, seq & 255]),
    random: countingRandom(),
  });

async function hello(tag: Ntag424Sim, transport?: string) {
  const send = f.sendOf(tag);
  await send(selectNdefApp());
  const hw = splitResponse(await send(native(INS.getVersion))).data;
  const sw = splitResponse(await send(native(INS.additional))).data;
  const prod = splitResponse(await send(native(INS.additional))).data;
  const sig = splitResponse(await send(native(INS.readSig, new Uint8Array([0])))).data;
  const auth1 = splitResponse(await send(authFirstApdu(0))).data;
  return TagProgramStartSchema.parse({
    uid: bytesToHex(prod.slice(0, 7)),
    version: bytesToHex(new Uint8Array([...hw, ...sw, ...prod])),
    sig: bytesToHex(sig),
    auth1: bytesToHex(auth1),
    purpose: 'blank',
    ...(transport ? { transport } : {}),
    idem: `relay-${++seq}-${Math.random().toString(36).slice(2)}`,
  });
}

type Staff = 'manager' | 'desk' | null;
type Platform = 'ios' | 'android' | 'browser' | null;

/** A paired device of the default org, with a staff member bound and a last report, as asked. */
async function device(
  opts: { staff?: Staff; report?: Platform; role?: 'scan' | 'kiosk' | 'monitor' | 'customer' } = {},
) {
  const staff = opts.staff === undefined ? 'manager' : opts.staff;
  const member = staff ? await f.kit.staff(staff) : null;
  const scanner = await f.kit.scanner({
    templateIds: [tpl],
    deviceRole: opts.role ?? 'scan',
    ...(member ? { staffId: member.id } : {}),
    settings: staff ? { staffSignIn: true } : {},
  });
  await workspace(
    f.kit,
    scanner,
    { templateIds: [tpl] },
    { ...DEFAULT_SETTINGS, staffSignIn: !!member },
  );
  const report = opts.report === undefined ? 'android' : opts.report;
  if (report)
    await run(
      db(),
      'UPDATE scanning_devices SET capabilities = ?, reported_at = ? WHERE scanner_id = ?',
      [
        JSON.stringify({
          ...REPORT,
          ...(report === 'browser' ? {} : { native: { platform: report, ...NATIVE } }),
        }),
        f.kit.clock.now(),
        scanner.id,
      ],
    );
  return { scanner, staff: member };
}

const start = (headers: Record<string, string>, body: unknown) =>
  f.kit.post(headers, '/tag-programs', body);
const problem = async (r: Response) => (await r.json()) as { code?: string };
const programAudit = (action = 'nfc_tag.program_started') =>
  all<{ actor_type: string; actor_id: string; detail: string }>(
    db(),
    'SELECT actor_type, actor_id, detail FROM audit_log WHERE action = ? ORDER BY id DESC',
    [action],
  );
const relayOf = async () => JSON.parse((await programAudit())[0]?.detail ?? '{}').relay;

async function refuses(r: Response) {
  expect(r.status, await r.clone().text()).toBe(403);
  expect((await problem(r)).code).toBe('TAG_PROGRAM_RELAY');
}

describe('a Manager on the phone app', () => {
  it('starts over a built-in reader; the audit carries the relay and the staff member', async () => {
    const d = await device({ report: 'ios' });
    const r = await start(d.scanner.headers, await hello(sim(), 'builtin'));
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await programAudit();
    expect(row).toMatchObject({ actor_type: 'scanner', actor_id: d.scanner.id });
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({
      relay: { platform: 'ios', transport: 'builtin' },
      staffId: d.staff?.id,
    });
  });

  it('the later calls of the hold audit the transport it started with', async () => {
    const d = await device();
    const tag = sim();
    const body = await hello(tag, 'usb');
    const started = (await (await start(d.scanner.headers, body)).json()) as { id: string };
    const next = await f.kit.post(d.scanner.headers, `/tag-programs/${started.id}/abort`, {
      responses: [],
      why: 'cancelled',
    });
    expect(next.status, await next.clone().text()).toBe(200);
    const [row] = await programAudit('nfc_tag.program_failed');
    expect(JSON.parse(row?.detail ?? '{}').relay).toEqual({
      platform: 'android',
      transport: 'usb',
    });
  });
});

describe('the relay is refused', () => {
  it('on a browser report, with no report, and on a report that has gone', async () => {
    for (const report of ['browser', null] as const) {
      const d = await device({ report });
      await refuses(await start(d.scanner.headers, await hello(sim(), 'builtin')));
    }
  });

  it('over a transport that may not program, or none', async () => {
    const d = await device();
    for (const transport of ['web-bluetooth', 'keyboard', 'bluetooth', undefined])
      await refuses(await start(d.scanner.headers, await hello(sim(), transport)));
  });

  it('for a staff member who is not a Manager, and for a device with nobody signed in', async () => {
    for (const staff of ['desk', null] as const) {
      const d = await device({ staff });
      await refuses(await start(d.scanner.headers, await hello(sim(), 'builtin')));
    }
  });

  it('on a kiosk, a monitor and a customer screen', async () => {
    for (const role of ['kiosk', 'monitor', 'customer'] as const) {
      const d = await device({ role, staff: null });
      await refuses(await start(d.scanner.headers, await hello(sim(), 'builtin')));
    }
  });

  it('refuses before any program row, and logs nothing of the tag', async () => {
    const before = (await all(db(), 'SELECT id FROM nfc_tag_programs')).length;
    const d = await device({ report: 'browser' });
    await refuses(await start(d.scanner.headers, await hello(sim(), 'builtin')));
    expect((await all(db(), 'SELECT id FROM nfc_tag_programs')).length).toBe(before);
  });
});

describe('an admin acting through the device it last reported from', () => {
  const asAdmin = async (report: Platform) => {
    const d = await device({ staff: null, report });
    await run(
      db(),
      "UPDATE scanning_devices SET admin_user_id = 'admin-1', device_key = ? WHERE scanner_id = ?",
      [`k-${d.scanner.id}`, d.scanner.id],
    );
    return d;
  };
  const admin = () => ({ ...f.kit.admin(), 'x-passbook-scan-admin': '1' });

  it('starts, and the audit names the device', async () => {
    const d = await asAdmin('ios');
    const r = await start(admin(), { ...(await hello(sim(), 'usb')), scope: SCOPE });
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await programAudit();
    expect(row).toMatchObject({ actor_type: 'scanner', actor_id: d.scanner.id });
    expect(await relayOf()).toEqual({ platform: 'ios', transport: 'usb' });
  });

  it('is refused when the latest report is a browser', async () => {
    await run(db(), "DELETE FROM scanning_devices WHERE admin_user_id = 'admin-1'");
    await asAdmin('browser');
    await refuses(await start(admin(), { ...(await hello(sim(), 'builtin')), scope: SCOPE }));
  });
});

describe('an nfc:keys key of the org', () => {
  const key = (scopes = ['nfc:keys'], over: Parameters<typeof makeApiKey>[1] = {}) =>
    makeApiKey(f.kit.fx, {
      orgId: f.kit.org.id,
      scopes,
      mode: 'live',
      expiresAt: f.kit.clock.now() + 30 * 86_400_000,
      ...over,
    });
  const call = (headers: Record<string, string>, path: string, body: unknown) =>
    Promise.resolve(
      app.request(
        `https://wallet.test/api/v1/nfc${path}`,
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        f.kit.env,
      ),
    );

  it('drives the org reader; the audit says api', async () => {
    const k = await key();
    const r = await call(k.headers, '/tag-programs', await hello(sim(), 'usb'));
    expect(r.status, await r.clone().text()).toBe(200);
    const [row] = await programAudit();
    expect(row).toMatchObject({ actor_type: 'api_key' });
    expect(await relayOf()).toEqual({ platform: 'api', transport: 'usb' });
  });

  it('is refused over a transport that may not program', async () => {
    await refuses(await call((await key()).headers, '/tag-programs', await hello(sim())));
  });

  it('is refused without the scope', async () => {
    const k = await key(['nfc:read']);
    expect((await call(k.headers, '/tag-programs', await hello(sim(), 'usb'))).status).toBe(403);
  });

  it('finds nothing of another org, and nothing in test mode', async () => {
    const d = await device();
    const started = (await (await start(d.scanner.headers, await hello(sim(), 'usb'))).json()) as {
      id: string;
    };
    const other = await f.org();
    const foreign = await makeApiKey(f.kit.fx, {
      orgId: other.org.id,
      scopes: ['nfc:keys'],
      mode: 'live',
      expiresAt: f.kit.clock.now() + 86_400_000,
    });
    const step = { responses: ['00'.repeat(16)] };
    expect((await call(foreign.headers, `/tag-programs/${started.id}/auth`, step)).status).toBe(
      404,
    );
    const test = await key(['nfc:keys'], { mode: 'test' });
    expect((await call(test.headers, '/tag-programs', await hello(sim(), 'usb'))).status).toBe(404);
  });

  it("finds nothing of another org's device", async () => {
    const d = await device();
    const started = (await (await start(d.scanner.headers, await hello(sim(), 'usb'))).json()) as {
      id: string;
    };
    const other = await f.org();
    const staff = await makeScanStaff(f.kit.fx, { orgId: other.org.id, role: 'manager' });
    const foreign = await makeScanner(f.kit.fx, {
      orgId: other.org.id,
      staffId: staff.id,
      settings: { staffSignIn: true },
    });
    const r = await f.kit.post(foreign.headers, `/tag-programs/${started.id}/abort`, {
      responses: [],
      why: 'cancelled',
    });
    expect([403, 404]).toContain(r.status);
    expect((await problem(r)).code).not.toBe(undefined);
    expect(r.status).not.toBe(200);
  });
});

describe('a tag started elsewhere', () => {
  it('another scanner is told to finish on the original one', async () => {
    const tag = sim();
    const a = await f.authority({ scannerId: 'orig-a' });
    tag.tearAt(12, 'after');
    await expect(programTag(f.sendOf(tag), f.port(a))).rejects.toMatchObject({
      name: 'TagLostError',
    });
    tag.reattach();
    f.kit.clock.advance(61_000);
    const other = await f.authority({ scannerId: 'orig-b' });
    await expect(programTag(f.sendOf(tag), f.port(other))).rejects.toMatchObject({
      code: 'TAG_PROGRAM_FAILED',
      message: 'Finish on the original scanner.',
    });
  });
});
