import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseTagHold, TAG_HOLD_UID_HEADER } from '../../../shared/contracts/nfc-tag-writes.ts';
import { first } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { programTag } from './ntag424/sim/program.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice, keyJob } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

type Device = Awaited<ReturnType<typeof keyingDevice>>;
const holdOf = (d: Device, id: string, uid: string) =>
  h.f.kit.get({ ...d.scanner.headers, [TAG_HOLD_UID_HEADER]: uid }, `/tags/writes/${id}/hold`);

describe('a key job through its holds', () => {
  it('serves the bound hold with the challenge and part 2 hash, and keys the tag', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const { uid, version, sig, idem } = await h.hello(sim, 'builtin');
    const keyings = await h.f.kit.post(d.scanner.headers, `/tag-jobs/${jobId}/keyings`, {
      idem,
      uid,
      version,
      sig,
      transport: 'builtin',
    });
    expect(keyings.status).toBe(200);
    const { holdId } = (await keyings.json()) as { holdId: string };

    const post = (path: string, body: unknown) => h.f.kit.post(d.scanner.headers, path, body);
    const inner = httpPort(post, {
      transport: 'builtin',
      jobId,
      extra: { keyingId: holdId },
    });
    let bound: ReturnType<typeof parseTagHold> = null;
    let part2 = '';
    const port = {
      ...inner,
      start: async (req: Parameters<typeof inner.start>[0]) => {
        const started = await inner.start({ ...req, uid, version, sig });
        part2 = started.apdus[0] ?? '';
        const r = await holdOf(d, holdId, uid);
        expect(r.status, await r.clone().text()).toBe(200);
        bound = parseTagHold(await r.json());
        return started;
      },
      result: (id: string, req: Parameters<typeof inner.result>[1]) =>
        post(`/tag-programs/${id}/result`, {
          jobId,
          responses: req.responses,
          readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: req.url } },
        }).then((r) => r.json()),
    } as typeof inner;
    sim.reattach();
    await programTag(h.f.sendOf(sim), port, 'blank');

    const data = new Uint8Array(Buffer.from(part2, 'hex').subarray(5, 37));
    expect(bound).toMatchObject({ id: holdId, intent: 'program', purpose: 'blank' });
    expect((bound as { part2Sha256?: string } | null)?.part2Sha256).toBe(await sha256Hex(data));
    expect((bound as { challenge?: string } | null)?.challenge).toBe(
      (
        await first<{ challenge: string }>(
          h.db(),
          'SELECT challenge FROM nfc_tag_keying WHERE id = ?',
          [holdId],
        )
      )?.challenge,
    );
    const row = await first<{ status: string }>(
      h.db(),
      'SELECT status FROM nfc_tag_keying WHERE id = ?',
      [holdId],
    );
    expect(row?.status).toBe('keyed');
    await h.f.expectKeysMatch(sim);
  });
});

describe('a key job without a hold', () => {
  it('has no hold to serve before keyings started', async () => {
    const d = await keyingDevice(h);
    const r = await holdOf(d, h.f.kit.fx.ids.id(), '04aabbccddeeff');
    expect(r.status).toBe(404);
  });

  it('refuses a program start that names no keying', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const body = await h.hello(sim, 'builtin', 'blank', jobId);
    const r = await h.f.kit.post(d.scanner.headers, '/tag-programs', body);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ code: 'TAG_JOB_MISMATCH' });
    const count = await first<{ n: number }>(
      h.db(),
      'SELECT COUNT(*) AS n FROM nfc_tag_keying WHERE job_id = ?',
      [jobId],
    );
    expect(count?.n).toBe(0);
  });
});
