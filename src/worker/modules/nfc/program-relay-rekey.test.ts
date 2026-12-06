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
vi.mock('./tag-jobs-authority.ts', async (orig) => {
  const m = await orig<typeof import('./tag-jobs-authority.ts')>();
  return { ...m, jobTagAuthority: vi.fn(m.jobTagAuthority) };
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

describe('a device rekeys a keyed tag under its job', () => {
  for (const flag of [undefined, '0', '1']) {
    for (const transport of ['usb', 'builtin', 'ble', undefined]) {
      it(`with the flag ${flag ?? 'unset'} over ${transport ?? 'no transport'}`, async () => {
        await withFlag(flag, async () => {
          const sim = await keyed();
          const d = await h.device({ report: 'ios' });
          const jobId = await h.rekeyJob(d.scanner.id, sim);
          const port = httpPort(viaDevice(d.scanner.headers), { transport, jobId });
          await programTag(h.f.sendOf(sim), port, 'rekey');
          expect(await h.granted()).toMatchObject({
            jobKind: 'rekey',
            jobId,
            relay: { platform: 'device' },
          });
          await rekeyed(sim);
        });
      });
    }
  }

  it('on either native platform, whatever the staff member signed in', async () => {
    for (const [report, staff] of [
      ['android', 'desk'],
      ['ios', null],
    ] as const) {
      const sim = await keyed();
      const d = await h.device({ report, staff });
      const jobId = await h.rekeyJob(d.scanner.id, sim);
      await programTag(h.f.sendOf(sim), httpPort(viaDevice(d.scanner.headers), { jobId }), 'rekey');
      await rekeyed(sim);
    }
  });

  it('a completed program settles its job: done, one item, ended by the device', async () => {
    const sim = await keyed();
    const d = await h.device();
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const state = () =>
      first<{
        state: string;
        done_count: number;
        ended_by: string | null;
        ended_at: number | null;
      }>(h.db(), 'SELECT state, done_count, ended_by, ended_at FROM nfc_tag_jobs WHERE id = ?', [
        jobId,
      ]);
    expect((await state())?.state).not.toBe('done');
    await programTag(h.f.sendOf(sim), httpPort(viaDevice(d.scanner.headers), { jobId }), 'rekey');
    await rekeyed(sim);
    expect(await state()).toMatchObject({ state: 'done', done_count: 1, ended_by: 'device' });
    expect((await state())?.ended_at).not.toBeNull();
  });

  it('a second rekey returns the versions to the first set', async () => {
    const sim = await keyed();
    const d = await h.device();
    // The first rekey settles its job, so the second one is a new job.
    const port = async () =>
      httpPort(viaDevice(d.scanner.headers), { jobId: await h.rekeyJob(d.scanner.id, sim) });
    await programTag(h.f.sendOf(sim), await port(), 'rekey');
    sim.reattach();
    await programTag(h.f.sendOf(sim), await port(), 'rekey');
    expect(sim.tag.versions).toEqual([1, 1, 1, 1, 1]);
    await h.f.expectKeysMatch(sim);
  });
});

describe('a rekey is refused', () => {
  it('with no job: 403 TAG_JOB_REQUIRED, before anything is held', async () => {
    const sim = await keyed();
    const d = await h.device();
    const before = await h.programCount();
    const r = await h.start(d.scanner.headers, await h.hello(sim, 'usb', 'rekey'));
    expect(r.status, await r.clone().text()).toBe(403);
    expect((await h.problem(r)).code).toBe('TAG_JOB_REQUIRED');
    expect(await h.programCount()).toBe(before);
  });

  it('without a native app report, whatever the transport (native.platform is required)', async () => {
    for (const report of ['browser', null] as const) {
      const sim = await keyed();
      const d = await h.device({ report });
      const jobId = await h.rekeyJob(d.scanner.id, sim);
      const before = await h.programCount();
      await h.refuses(
        await h.start(d.scanner.headers, await h.hello(sim, 'usb', 'rekey', jobId)),
        'platform',
      );
      expect(await h.programCount()).toBe(before);
    }
  });

  it('with a stale report', async () => {
    const sim = await keyed();
    const d = await h.device({ reportAgeMs: 16 * 60_000 });
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    await h.refuses(
      await h.start(d.scanner.headers, await h.hello(sim, 'usb', 'rekey', jobId)),
      'platform',
    );
  });

  it("on a tag that is not the job's: 409 TAG_JOB_MISMATCH, nothing held", async () => {
    const sim = await keyed();
    const d = await h.device();
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const before = await h.programCount();
    const r = await h.start(d.scanner.headers, await h.hello(h.sim(), 'usb', 'rekey', jobId));
    expect(r.status, await r.clone().text()).toBe(409);
    expect((await h.problem(r)).code).toBe('TAG_JOB_MISMATCH');
    expect(await h.programCount()).toBe(before);
  });

  it("on another device's job, an ended job and an unknown job: the same 404", async () => {
    const sim = await keyed();
    const d = await h.device();
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const other = await h.device();
    const body = await h.hello(sim, 'usb', 'rekey', jobId);
    expect((await h.start(other.scanner.headers, body)).status).toBe(404);
    expect((await h.start(d.scanner.headers, { ...body, jobId: h.f.kit.fx.ids.id() })).status).toBe(
      404,
    );
    await run(
      h.db(),
      "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'device' WHERE id = ?",
      [h.f.kit.clock.now(), jobId],
    );
    const r = await h.start(d.scanner.headers, body);
    expect(r.status).toBe(409);
    expect((await h.problem(r)).code).toBe('TAG_JOB_ENDED');
  });

  it('with a body that carries a purpose or a scope beside the job', async () => {
    const sim = await keyed();
    const d = await h.device();
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const body = await h.hello(sim, 'usb', 'rekey', jobId);
    for (const extra of [{ purpose: 'rekey' }, { scope: h.scope }])
      expect((await h.start(d.scanner.headers, { ...body, ...extra })).status).toBe(422);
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
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const port = httpPort(viaDevice(d.scanner.headers), { transport: 'usb', jobId });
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
    const jobId = await h.rekeyJob(d.scanner.id, sim);
    const r = await h.start(d.scanner.headers, await h.hello(sim, 'usb', 'rekey', jobId));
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
