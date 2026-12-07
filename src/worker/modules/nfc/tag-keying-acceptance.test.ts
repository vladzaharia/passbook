import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { programTag } from './ntag424/sim/program.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice, keyJob, keyTag, startKeying } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

const codeOf = async (r: Response) => ((await r.json()) as { code?: string }).code;
const tear = async (d: Awaited<ReturnType<typeof keyingDevice>>, jobId: string, sim = h.sim()) => {
  await expect(keyTag(h, d, jobId, sim, 'builtin', 11)).rejects.toMatchObject({
    name: 'TagLostError',
  });
  sim.reattach();
  return sim;
};

describe('the hold of a keying', () => {
  it('stores part2Sha256 as the SHA-256 of the 32 data bytes of auth part 2', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const r = await startKeying(h, d.scanner.headers, jobId, sim);
    const { holdId } = (await r.json()) as { holdId: string };
    const body = { ...(await h.hello(sim, 'builtin', 'blank', jobId)), keyingId: holdId };
    const started = await h.f.kit.post(d.scanner.headers, '/tag-programs', body);
    expect(started.status).toBe(200);
    const { apdus } = (await started.json()) as { apdus: string[] };
    const apdu = Buffer.from(apdus[0] ?? '', 'hex');
    expect(apdu).toHaveLength(38);
    const row = await first<{ part2_sha256: string; challenge: string }>(
      h.db(),
      'SELECT part2_sha256, challenge FROM nfc_tag_keying WHERE id = ?',
      [holdId],
    );
    expect(row?.part2_sha256).toBe(await sha256Hex(new Uint8Array(apdu.subarray(5, 37))));
    expect(row?.challenge).toBe(body.auth1.toLowerCase());
  });
});

const endJob = (id: string) =>
  run(
    h.db(),
    "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'creator' WHERE id = ?",
    [h.f.kit.clock.now(), id],
  );

describe('finishing a torn key', () => {
  it("is refused to another scanner's key job [FINISH_ON_ORIGINAL]", async () => {
    const d = await keyingDevice(h);
    const other = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = await tear(d, jobId);
    h.f.kit.clock.advance(61_000);
    const second = await keyJob(h, other.scanner.id);
    const k = await startKeying(h, other.scanner.headers, second, sim);
    let r = k;
    if (k.ok) {
      const { holdId } = (await k.json()) as { holdId: string };
      const body = { ...(await h.hello(sim, 'builtin', 'blank', second)), keyingId: holdId };
      r = await h.f.kit.post(other.scanner.headers, '/tag-programs', body);
    }
    expect(r.status).toBe(409);
    expect(await codeOf(r)).toBe('TAG_PROGRAM_FAILED');
    const row = await first<{ status: string }>(
      h.db(),
      "SELECT status FROM nfc_tag_keying WHERE status = 'started'",
    );
    expect(row?.status).toBe('started');
  });

  it('is done by a second key job of the same scanner', async () => {
    const d = await keyingDevice(h);
    const first1 = await keyJob(h, d.scanner.id);
    const sim = await tear(d, first1);
    await endJob(first1);
    const second = await keyJob(h, d.scanner.id);
    const id = await keyTag(h, d, second, sim);
    await h.f.expectKeysMatch(sim);
    const rec = await all<{ id: string; status: string; job_id: string }>(
      h.db(),
      "SELECT id, status, job_id FROM nfc_tag_keying WHERE status = 'keyed' AND id = ?",
      [id],
    );
    expect(rec).toEqual([{ id, status: 'keyed', job_id: second }]);
  });

  it('leaves a station its finish only: a fresh start is still refused afterwards', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = await tear(d, jobId);
    h.f.kit.clock.advance(61_000);
    const station = await h.key();
    const port = httpPort((p, b) => h.call(station.headers, p, b), { transport: 'usb' });
    await programTag(h.f.sendOf(sim), port, 'blank');
    const fresh = await h.call(station.headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(fresh.status).toBe(409);
    expect(await codeOf(fresh)).toBe('KEYSET_NOT_PROGRAMMABLE');
    const again = await h.call(station.headers, '/tag-programs', await h.hello(sim, 'usb'));
    expect(again.status).toBeGreaterThanOrEqual(400);
  });
});
