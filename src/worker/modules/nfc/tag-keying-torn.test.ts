import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { programTag } from './ntag424/sim/program.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice, keyJob, keyTag } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

const rows = (keyingId: string) =>
  first<{ status: string; via: string; tag_id: string | null; part2_sha256: string | null }>(
    h.db(),
    'SELECT status, via, tag_id, part2_sha256 FROM nfc_tag_keying WHERE id = ?',
    [keyingId],
  );

describe('a torn key', () => {
  it('is finished by the same device on its next tap under the same job', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    const first1 = await keyJob(h, d.scanner.id);
    await expect(keyTag(h, d, first1, sim, 'builtin', 11)).rejects.toMatchObject({
      name: 'TagLostError',
    });
    sim.reattach();
    await keyTag(h, d, first1, sim);
    await h.f.expectKeysMatch(sim);
    const keyed = await all<{ via: string }>(
      h.db(),
      "SELECT via FROM nfc_tag_keying WHERE status = 'keyed' AND job_id = ?",
      [first1],
    );
    expect(keyed).toHaveLength(1);
  });

  it('is finished by an nfc:keys station and the record stays on the device', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    const jobId = await keyJob(h, d.scanner.id);
    await expect(keyTag(h, d, jobId, sim, 'builtin', 11)).rejects.toMatchObject({
      name: 'TagLostError',
    });
    sim.reattach();
    h.f.kit.clock.advance(61_000);
    const station = await h.key();
    const port = httpPort((p, b) => h.call(station.headers, p, b), { transport: 'usb' });
    await programTag(h.f.sendOf(sim), port, 'blank');
    await h.f.expectKeysMatch(sim);
    const rec = await all<{ via: string; status: string }>(
      h.db(),
      'SELECT via, status FROM nfc_tag_keying WHERE job_id = ?',
      [jobId],
    );
    expect(rec).toEqual([{ via: 'device', status: 'keyed' }]);
    const stations = await all(h.db(), "SELECT id FROM nfc_tag_keying WHERE via = 'station'");
    expect(stations).toHaveLength(0);
  });

  it('is not started by a station on a page-keying keyset', async () => {
    const station = await h.key();
    const r = await h.call(station.headers, '/tag-programs', await h.hello(h.sim(), 'usb'));
    expect(r.status).toBe(409);
    expect(((await r.json()) as { code?: string }).code).toBe('KEYSET_NOT_PROGRAMMABLE');
  });

  it('survives a tag lost after the third key change and rebinds part 2 [R3]', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    const jobId = await keyJob(h, d.scanner.id);
    await expect(keyTag(h, d, jobId, sim, 'builtin', 12)).rejects.toMatchObject({
      name: 'TagLostError',
    });
    expect(sim.tag.versions).toEqual([0, 1, 1, 1, 0]);
    const before = await all<{ id: string; part2_sha256: string; attempts: number }>(
      h.db(),
      'SELECT id, part2_sha256, attempts FROM nfc_tag_keying WHERE job_id = ?',
      [jobId],
    );
    expect(before).toHaveLength(1);
    sim.reattach();
    const id = await keyTag(h, d, jobId, sim);
    await h.f.expectKeysMatch(sim);
    const after = await rows(id);
    expect(after?.status).toBe('keyed');
    expect(after?.part2_sha256).not.toBe(before[0]?.part2_sha256);
  });

  it('is not blank at /auth once another key is on it', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    sim.tag.keys[0] = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const jobId = await keyJob(h, d.scanner.id);
    await expect(keyTag(h, d, jobId, sim)).rejects.toMatchObject({ code: 'TAG_NOT_BLANK' });
    const rec = await first<{ status: string }>(
      h.db(),
      'SELECT status FROM nfc_tag_keying WHERE job_id = ? ORDER BY started_at DESC',
      [jobId],
    );
    expect(rec?.status).toBe('failed');
  });
});

describe('a torn key and a station key', () => {
  it('is not finished by another program key bound to the keyset [R1]', async () => {
    const d = await keyingDevice(h);
    const sim = h.sim();
    const jobId = await keyJob(h, d.scanner.id);
    await expect(keyTag(h, d, jobId, sim, 'builtin', 11)).rejects.toMatchObject({
      name: 'TagLostError',
    });
    sim.reattach();
    h.f.kit.clock.advance(61_000);
    const station = await h.key(['nfc:program']);
    const r = await h.call(station.headers, '/tag-programs', await h.hello(sim, 'usb'));
    expect(r.status).toBe(409);
    expect(((await r.json()) as { code?: string }).code).toBe('KEYSET_NOT_PROGRAMMABLE');
    const rec = await all<{ status: string }>(
      h.db(),
      'SELECT status FROM nfc_tag_keying WHERE job_id = ?',
      [jobId],
    );
    expect(rec).toEqual([{ status: 'started' }]);
  });
});
