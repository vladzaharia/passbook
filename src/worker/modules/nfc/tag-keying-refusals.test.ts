import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { programTag } from './ntag424/sim/program.ts';
import type { Ntag424Sim } from './ntag424/sim/tag.ts';
import { HttpRefusal, httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { keyingDevice, keyJob, keyTag, startKeying } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

const codeOf = async (r: Response) => ((await r.json()) as { code?: string }).code;

describe('a key job result', () => {
  it('without the job id is refused for a device on a key job [H1]', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const r = await startKeying(h, d.scanner.headers, jobId, sim);
    const keyingId = ((await r.json()) as { holdId: string }).holdId;
    const post = (path: string, body: unknown) => h.f.kit.post(d.scanner.headers, path, body);
    const inner = httpPort(post, { transport: 'builtin', jobId, extra: { keyingId } });
    const port = {
      ...inner,
      result: async (id: string, req: Parameters<typeof inner.result>[1]) => {
        const res = await post(`/tag-programs/${id}/result`, {
          responses: req.responses,
          readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: req.url } },
          bind: { passId: h.f.kit.fx.ids.id(), scope: 'user' },
        });
        throw new HttpRefusal(res.status, await codeOf(res));
      },
    } as typeof inner;
    await expect(programTag(h.f.sendOf(sim), port, 'blank')).rejects.toMatchObject({
      status: 409,
      code: 'TAG_JOB_MISMATCH',
    });
    const bound = await all(h.db(), 'SELECT id FROM tag_bindings', []);
    expect(bound).toHaveLength(0);
  });
});

describe('the keying budget of a tag', () => {
  const torn = async (
    d: Awaited<ReturnType<typeof keyingDevice>>,
    jobId: string,
    sim: Ntag424Sim,
  ) => {
    await expect(keyTag(h, d, jobId, sim, 'builtin', 11)).rejects.toMatchObject({
      name: 'TagLostError',
    });
    sim.reattach();
  };

  it('stops the fourth keying of one UID in a job with a stable code [M1]', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    for (let i = 0; i < 3; i++) await torn(d, jobId, sim);
    const r = await startKeying(h, d.scanner.headers, jobId, sim);
    expect(r.status).toBe(409);
    expect(await codeOf(r)).toBe('TAG_JOB_TAG_RETRIES');
  });

  it('holds under parallel starts, never a 500 [M1]', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    await torn(d, jobId, sim);
    const hellos = [];
    for (let i = 0; i < 5; i++) hellos.push(await h.hello(sim, 'builtin'));
    const rs = await Promise.all(
      hellos.map((x) =>
        h.f.kit.post(d.scanner.headers, `/tag-jobs/${jobId}/keyings`, {
          idem: x.idem,
          uid: x.uid,
          version: x.version,
          sig: x.sig,
          transport: 'builtin',
        }),
      ),
    );
    expect(rs.every((r) => r.status < 500)).toBe(true);
    const n = await all<{ id: string }>(h.db(), 'SELECT id FROM nfc_tag_keying WHERE job_id = ?', [
      jobId,
    ]);
    expect(n.length).toBeLessThanOrEqual(3);
  });
});

describe('a keyset that gains a station key', () => {
  it('is refused at the start of the program [L1]', async () => {
    const d = await keyingDevice(h);
    const jobId = await keyJob(h, d.scanner.id);
    const sim = h.sim();
    const r = await startKeying(h, d.scanner.headers, jobId, sim);
    expect(r.status).toBe(200);
    await h.key(['nfc:program']);
    await expect(keyTag(h, d, jobId, h.sim())).rejects.toBeTruthy();
  });
});

describe('the staff on a key job device', () => {
  it('a desk member (operate only) cannot start a keying [L4]', async () => {
    const deskDev = await keyingDevice(h, { staff: 'desk' });
    const job = await keyJob(h, deskDev.scanner.id);
    const refused = await startKeying(h, deskDev.scanner.headers, job, h.sim());
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const made = await all(h.db(), 'SELECT id FROM nfc_tag_keying WHERE job_id = ?', [job]);
    expect(made).toHaveLength(0);
  });
});
