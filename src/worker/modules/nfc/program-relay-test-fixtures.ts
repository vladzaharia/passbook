import { expect, vi } from 'vitest';
import type { z } from 'zod';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { TagJobProgramStartSchema } from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import { TagProgramStartSchema } from '../../../shared/contracts/nfc-tag-programs.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { DEFAULT_SETTINGS } from '../scan/dto-console.ts';
import { workspace } from '../scan/repo-session-activity-authority-test-fixtures.ts';
import { INS, native, selectNdefApp, splitResponse } from './ntag424/apdu.ts';
import { authFirstApdu } from './ntag424/ev2.ts';
import { countingRandom } from './ntag424/sim/fixtures.ts';
import { Ntag424Sim } from './ntag424/sim/tag.ts';
import { programFixture } from './program-test-fixtures.ts';
import { bytesToHex } from './sun.ts';
import { jobTagAuthority } from './tag-jobs-authority.ts';
import { tagRef } from './tag-ref.ts';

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

/**
 * The program fixture and the helpers the relay tests share. The test file must mock `./program-relay.ts` so
 * that `jobTagAuthority` (`./tag-jobs-authority.ts`) is a spy (see `granted`).
 */
export async function relayHarness(options: { pageKeying?: boolean } = {}) {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const f = await programFixture(options);
  const tpl = await f.kit.scanTemplate('Relay card', { actions: [CHECK_IN] });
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

  async function hello(
    tag: Ntag424Sim,
    transport?: string,
    purpose?: 'blank' | 'rekey',
  ): Promise<z.infer<typeof TagProgramStartSchema>>;
  async function hello(
    tag: Ntag424Sim,
    transport: string | undefined,
    purpose: 'blank' | 'rekey',
    jobId: string,
  ): Promise<z.infer<typeof TagJobProgramStartSchema>>;
  async function hello(
    tag: Ntag424Sim,
    transport?: string,
    purpose: 'blank' | 'rekey' = 'blank',
    jobId?: string,
  ) {
    const send = f.sendOf(tag);
    await send(selectNdefApp());
    const hw = splitResponse(await send(native(INS.getVersion))).data;
    const sw = splitResponse(await send(native(INS.additional))).data;
    const prod = splitResponse(await send(native(INS.additional))).data;
    const sig = splitResponse(await send(native(INS.readSig, new Uint8Array([0])))).data;
    const auth1 = splitResponse(await send(authFirstApdu(0))).data;
    const body = {
      uid: bytesToHex(prod.slice(0, 7)),
      version: bytesToHex(new Uint8Array([...hw, ...sw, ...prod])),
      sig: bytesToHex(sig),
      auth1: bytesToHex(auth1),
      ...(transport ? { transport } : {}),
      idem: `relay-${++seq}-${Math.random().toString(36).slice(2)}`,
    };
    return jobId
      ? TagJobProgramStartSchema.parse({ ...body, jobId })
      : TagProgramStartSchema.parse({ ...body, purpose });
  }

  /**
   * A live `rekey` job of the device for the org's tag the simulator holds, made by an `nfc:keys` key (its
   * creator epoch is that key's). The tag must already be known to the org (first keyed).
   */
  async function rekeyJob(scannerId: string, tag: Ntag424Sim, over: { tagId?: string } = {}) {
    const creator = await key();
    const { ref } = await tagRef(
      f.kit.env,
      f.kit.org.id,
      'live',
      bytesToHex(tag.tag.uid as Uint8Array),
    );
    const row = await first<{ id: string }>(
      db(),
      'SELECT id FROM nfc_tags WHERE org_id = ? AND mode = ? AND tag_ref = ?',
      [f.kit.org.id, 'live', ref],
    );
    const org = await first<{ access_revision: number }>(
      db(),
      'SELECT access_revision FROM orgs WHERE id = ?',
      [f.kit.org.id],
    );
    const id = f.kit.fx.ids.id();
    await run(
      db(),
      `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id,
         created_by_name, creator_epoch, tag_id, binding, lock, target_count, created_at)
       VALUES (?, ?, 'live', 'rekey', 'pending', ?, 'api_key', ?, 'key', ?, ?, NULL, 'none', 1, ?)`,
      [
        id,
        f.kit.org.id,
        scannerId,
        creator.id,
        JSON.stringify({
          kind: 'api_key',
          keyId: creator.id,
          scope: 'nfc:keys',
          orgAccessRevision: org?.access_revision ?? 1,
        }),
        over.tagId ?? row?.id ?? '',
        f.kit.clock.now(),
      ],
    );
    return id;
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

  /** Every relay refusal line logged so far, oldest first. */
  const refusalLines = () =>
    warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('nfc.program.relay_refused'));
  const reasons = () => refusalLines().map((l) => /"reason":"([a-z_]+)"/.exec(l)?.[1]);

  /** A 403 `TAG_PROGRAM_RELAY` whose latest log line carries `reason`. */
  async function refuses(r: Response, reason: string) {
    expect(r.status, await r.clone().text()).toBe(403);
    expect((await problem(r)).code).toBe('TAG_PROGRAM_RELAY');
    expect(reasons().at(-1)).toBe(reason);
  }

  /** What the last device call was granted, before the route's own rules; undefined when it was refused. */
  async function granted() {
    const last = vi.mocked(jobTagAuthority).mock.results.at(-1);
    return last?.type === 'return' ? await last.value.catch(() => undefined) : undefined;
  }

  /** A station key (`nfc:program` without `nfc:keys`) of a live key is bound to `keysetId`, the fixture's keyset by default. */
  async function key(
    scopes = ['nfc:keys'],
    over: Parameters<typeof makeApiKey>[1] = {},
    keysetId: string | null = f.keyset.id,
  ) {
    const made = await makeApiKey(f.kit.fx, {
      orgId: f.kit.org.id,
      scopes,
      mode: 'live',
      expiresAt: f.kit.clock.now() + 30 * 86_400_000,
      ...over,
    });
    if (keysetId && scopes.includes('nfc:program') && !scopes.includes('nfc:keys') && !over.mode)
      await run(
        db(),
        'INSERT INTO api_key_keysets (key_id, keyset_id, created_at) VALUES (?, ?, ?)',
        [made.id, keysetId, f.kit.clock.now()],
      );
    return made;
  }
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

  /** Starts a program through an `nfc:keys` key (the only path that may run `blank`) and returns its id. */
  async function started(transport = 'usb') {
    const r = await call((await key()).headers, '/tag-programs', await hello(sim(), transport));
    expect(r.status, await r.clone().text()).toBe(200);
    return ((await r.json()) as { id: string }).id;
  }

  const programCount = async () => (await all(db(), 'SELECT id FROM nfc_tag_programs')).length;

  return {
    f,
    tpl,
    scope,
    app,
    db,
    sim,
    hello,
    rekeyJob,
    report,
    device,
    start,
    problem,
    programAudit,
    relayOf,
    refusalLines,
    reasons,
    refuses,
    granted,
    key,
    call,
    started,
    programCount,
  };
}

export type RelayHarness = Awaited<ReturnType<typeof relayHarness>>;
