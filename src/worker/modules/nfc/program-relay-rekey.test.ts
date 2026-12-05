import { beforeAll, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { keysetAdmin } from '../scan/sun-test-fixtures.ts';
import { importTags } from './import.ts';
import { programTag } from './ntag424/sim/program.ts';
import type { Ntag424Sim } from './ntag424/sim/tag.ts';
import { HttpRefusal, httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { bytesToHex, hexToBytes } from './sun.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./program-relay.ts', async (orig) => {
  const m = await orig<typeof import('./program-relay.ts')>();
  return { ...m, scannerProgramAuthority: vi.fn(m.scannerProgramAuthority) };
});

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness();
});

type Headers = Record<string, string>;
const viaDevice = (headers: Headers) => (path: string, body: unknown) =>
  h.f.kit.post(headers, path, body);

/** A tag first keyed by the station-side authority (no scanner credential ever does that). */
async function keyed() {
  const sim = h.sim();
  await h.f.finish(sim, h.f.port(await h.f.authority()));
  return sim;
}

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

const rekeyed = (sim: Ntag424Sim) => {
  expect(sim.tag.versions).toEqual([129, 129, 129, 129, 129]);
  return h.f.expectKeysMatch(sim);
};

describe('a Manager device rekeys a keyed tag', () => {
  for (const flag of [undefined, '0', '1']) {
    for (const transport of ['usb', 'builtin', 'ble', undefined]) {
      it(`with the flag ${flag ?? 'unset'} over ${transport ?? 'no transport'}`, async () => {
        await withFlag(flag, async () => {
          const sim = await keyed();
          const d = await h.device({ report: 'ios' });
          const port = httpPort(viaDevice(d.scanner.headers), { transport });
          await programTag(h.f.sendOf(sim), port, 'rekey');
          expect(await h.granted()).toMatchObject({ manager: true, relay: { platform: 'device' } });
          await rekeyed(sim);
        });
      });
    }
  }

  it('whatever the device reported, even nothing', async () => {
    for (const report of ['android', 'browser', null] as const) {
      const sim = await keyed();
      const d = await h.device({ report });
      await programTag(h.f.sendOf(sim), httpPort(viaDevice(d.scanner.headers)), 'rekey');
      await rekeyed(sim);
    }
  });

  it('a second rekey returns the versions to the first set', async () => {
    const sim = await keyed();
    const d = await h.device();
    const port = () => httpPort(viaDevice(d.scanner.headers));
    await programTag(h.f.sendOf(sim), port(), 'rekey');
    sim.reattach();
    await programTag(h.f.sendOf(sim), port(), 'rekey');
    expect(sim.tag.versions).toEqual([1, 1, 1, 1, 1]);
    await h.f.expectKeysMatch(sim);
  });
});

describe('a rekey is refused', () => {
  it('to a desk staff device, before anything is held', async () => {
    const sim = await keyed();
    const d = await h.device({ staff: 'desk' });
    const before = await h.programCount();
    await h.refuses(await h.start(d.scanner.headers, await h.hello(sim, 'usb', 'rekey')), 'staff');
    expect(await h.programCount()).toBe(before);
  });

  it('on a tag the org does not know', async () => {
    const d = await h.device();
    const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb', 'rekey'));
    expect(r.status, await r.clone().text()).toBe(409);
    expect((await h.problem(r)).code).toBe('TAG_NOT_REKEYABLE');
  });
});

describe('an admin through a managed setup', () => {
  it('rekeys a keyed tag, every step under the same header', async () => {
    const sim = await keyed();
    const d = await h.device({ staff: null, report: 'ios' });
    await run(
      h.db(),
      `INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id)
       VALUES (?, ?, 'live', 1, ?)`,
      [d.scanner.id, h.f.kit.org.id, 'admin-1'],
    );
    const headers = { ...h.f.kit.admin(), 'x-passbook-scan-admin': '1' };
    const scope = { ...h.scope, setupId: d.scanner.id };
    // An admin's scope rides on every step, not only the start.
    const post = (path: string, body: unknown) =>
      h.f.kit.post(headers, path, { ...(body as object), scope });
    await programTag(h.f.sendOf(sim), httpPort(post, { transport: 'usb' }), 'rekey');
    await rekeyed(sim);
  });
});

describe('an org key', () => {
  it('rekeys a keyed tag over a listed transport', async () => {
    const sim = await keyed();
    const k = await h.key();
    const port = httpPort((p, b) => h.call(k.headers, p, b), { transport: 'usb' });
    await programTag(h.f.sendOf(sim), port, 'rekey');
    await rekeyed(sim);
  });
});

describe('a hold that changes under a rekey', () => {
  it('is ended when the Manager credential changes before auth: nothing is swapped', async () => {
    const sim = await keyed();
    const before = await h.f.stored(sim);
    const d = await h.device();
    const port = httpPort(viaDevice(d.scanner.headers), { transport: 'usb' });
    const started = await port.start(await h.hello(sim, 'usb', 'rekey'));
    await run(h.db(), 'UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE id = ?', [
      d.staff?.id ?? '',
    ]);
    const err = await port.auth(started.id, { responses: ['00'.repeat(16)] }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpRefusal);
    expect((err as HttpRefusal).status).toBeGreaterThanOrEqual(400);
    const after = await h.f.stored(sim);
    expect(bytesToHex(after?.k0 as Uint8Array)).toBe(bytesToHex(before?.k0 as Uint8Array));
    expect(bytesToHex(after?.k2 as Uint8Array)).toBe(bytesToHex(before?.k2 as Uint8Array));
  });
});

describe('a rekey body against an open blank row', () => {
  const K2 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const K0 = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';

  it('never resumes it: the row stays blank and the tag untouched', async () => {
    const sim = h.sim();
    const opened = await h.call(
      (await h.key()).headers,
      '/tag-programs',
      await h.hello(sim, 'usb'),
    );
    expect(opened.status).toBe(200);
    const id = ((await opened.json()) as { id: string }).id;
    // The same tag becomes known afterwards, as a supplier import with its K0.
    const uid = bytesToHex(sim.tag.uid as Uint8Array);
    sim.tag.keys[0] = hexToBytes(K0) as Uint8Array;
    sim.tag.keys[1] = h.f.keyset.meta;
    sim.tag.keys[2] = hexToBytes(K2) as Uint8Array;
    const admin = await keysetAdmin(h.f.kit, h.f.kit.org.id);
    const csv = `uid,key,k0\n${uid},${K2},${K0}`;
    await importTags(h.f.kit.ctx, admin, h.f.keyset.id, { csv, dryRun: false });
    const keys = sim.tag.keys.map((k) => bytesToHex(k as Uint8Array));

    const d = await h.device();
    const r = await h.start(d.scanner.headers, await h.hello(sim, 'usb', 'rekey'));
    expect(r.status, await r.clone().text()).toBeGreaterThanOrEqual(400);
    const row = await first<{ state: string; purpose: string }>(
      h.db(),
      'SELECT state, purpose FROM nfc_tag_programs WHERE id = ?',
      [id],
    );
    expect(row).toMatchObject({ state: 'started', purpose: 'blank' });
    expect(sim.tag.keys.map((k) => bytesToHex(k as Uint8Array))).toEqual(keys);
  });
});
