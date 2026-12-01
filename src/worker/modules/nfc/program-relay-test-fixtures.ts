import { expect } from 'vitest';
import { TagProgramStartSchema } from '../../../shared/contracts/nfc-tag-programs.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { DEFAULT_SETTINGS } from '../scan/dto-console.ts';
import { workspace } from '../scan/repo-session-activity-authority-test-fixtures.ts';
import { INS, native, selectNdefApp, splitResponse } from './ntag424/apdu.ts';
import { authFirstApdu } from './ntag424/ev2.ts';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { programFixture } from './program-test-fixtures.ts';
import { bytesToHex } from './sun.ts';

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
const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;

export type Staff = 'manager' | 'desk' | null;
export type Platform = 'ios' | 'android' | 'browser' | null;

/** The program fixture with the device relay switched on, and the helpers the relay tests share. */
export async function relayHarness() {
  const f = await programFixture();
  const tpl = await f.kit.scanTemplate('Relay card', { actions: [CHECK_IN] });
  f.kit.env.DEVICE_PROGRAM_RELAY_ENABLED = '1';
  const scope = { orgId: f.kit.org.id, timeZone: 'UTC' };
  const app = createApp({
    stores: (env) => createAuthStores(env, f.kit.clock),
    clock: f.kit.clock,
  });
  let seq = 0;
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

  /** Stores a device report for a scanner, `ageMs` old. */
  async function report(scannerId: string, platform: Platform, ageMs = 0, mode = 'live') {
    await run(
      db(),
      'UPDATE scanning_devices SET capabilities = ?, reported_at = ?, mode = ? WHERE scanner_id = ?',
      [
        JSON.stringify({
          ...REPORT,
          ...(platform === 'browser' ? {} : { native: { platform, ...NATIVE } }),
        }),
        f.kit.clock.now() - ageMs,
        mode,
        scannerId,
      ],
    );
  }

  /** A paired device of the default org, with a staff member bound and a last report, as asked. */
  async function device(
    opts: {
      staff?: Staff;
      report?: Platform;
      role?: 'scan' | 'kiosk' | 'monitor' | 'customer';
      reportAgeMs?: number;
    } = {},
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
    const platform = opts.report === undefined ? 'android' : opts.report;
    if (platform) await report(scanner.id, platform, opts.reportAgeMs ?? 0);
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

  /** Starts a program on `d` and returns its id. */
  async function started(d: { scanner: { headers: Record<string, string> } }, transport = 'usb') {
    const r = await start(d.scanner.headers, await hello(sim(), transport));
    expect(r.status, await r.clone().text()).toBe(200);
    return ((await r.json()) as { id: string }).id;
  }

  return {
    f,
    tpl,
    scope,
    app,
    db,
    sim,
    hello,
    report,
    device,
    start,
    problem,
    programAudit,
    relayOf,
    refuses,
    started,
  };
}

export type RelayHarness = Awaited<ReturnType<typeof relayHarness>>;
