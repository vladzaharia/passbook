import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TAG_HOLD_UID_HEADER } from '../../../shared/contracts/nfc-tag-writes.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { programTag } from './ntag424/sim/program.ts';
import { HOLD_TTL_MS } from './program-recover.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { tagHoldOf } from './tag-hold.ts';
import { keyingDevice, keyJob, startKeying } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

type Hold = Record<string, unknown>;

/** A started keying (the step before part 1) and a fetch of its hold the way perform-key makes it. */
async function keying() {
  const d = await keyingDevice(h);
  const jobId = await keyJob(h, d.scanner.id);
  const sim = h.sim();
  const { uid } = await h.hello(sim, 'builtin');
  const r = await startKeying(h, d.scanner.headers, jobId, sim);
  expect(r.status, await r.clone().text()).toBe(200);
  const { holdId } = (await r.json()) as { holdId: string };
  const hold = (headers: Record<string, string>, id = holdId, u = uid) =>
    h.f.kit.get({ ...headers, [TAG_HOLD_UID_HEADER]: u }, `/tags/writes/${id}/hold`);
  return { d, jobId, sim, uid, holdId, hold };
}

const refused = async (r: Response) => {
  expect(r.status).toBe(404);
  expect(((await r.json()) as { code: string }).code).toBe('TAG_NOT_FOUND');
};

describe('the keying pre-hold', () => {
  it('is served right after keyings with no challenge or part2Sha256', async () => {
    const k = await keying();
    const r = await k.hold(k.d.scanner.headers);
    expect(r.status, await r.clone().text()).toBe(200);
    const body = (await r.json()) as Hold;
    expect(Object.keys(body).sort()).toEqual(
      ['expiresAt', 'id', 'intent', 'lock', 'purpose', 'state', 'uid'].sort(),
    );
    expect(body).toEqual({
      id: k.holdId,
      intent: 'program',
      uid: k.uid,
      lock: 'none',
      expiresAt: body.expiresAt,
      state: 'started',
      purpose: 'blank',
    });
  });

  it('is served with challenge and part2Sha256 once the program has started', async () => {
    const k = await keying();
    const post = (path: string, body: unknown) => h.f.kit.post(k.d.scanner.headers, path, body);
    const inner = httpPort(post, {
      transport: 'builtin',
      jobId: k.jobId,
      extra: { keyingId: k.holdId },
    });
    let after: Hold | null = null;
    const port = {
      ...inner,
      start: async (req: Parameters<typeof inner.start>[0]) => {
        const out = await inner.start(req);
        after = (await (await k.hold(k.d.scanner.headers)).json()) as Hold;
        return out;
      },
      result: async (id: string, req: Parameters<typeof inner.result>[1]) => {
        const r = await post(`/tag-programs/${id}/result`, {
          jobId: k.jobId,
          responses: req.responses,
          readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: req.url } },
          ...(req.prove ? { prove: req.prove } : {}),
        });
        if (!r.ok) throw new Error(`result ${r.status}`);
        return r.json();
      },
    } as typeof inner;
    await programTag(h.f.sendOf(k.sim), port, 'blank');
    expect(after).toMatchObject({ id: k.holdId, purpose: 'blank' });
    expect(typeof (after as Hold | null)?.challenge).toBe('string');
    expect(typeof (after as Hold | null)?.part2Sha256).toBe('string');
  });

  it('is refused for another scanner, a wrong UID and an unknown id', async () => {
    const other = await keyingDevice(h);
    const k = await keying();
    await refused(await k.hold(other.scanner.headers));
    await refused(await k.hold(k.d.scanner.headers, k.holdId, '04ffffffffffff'));
    await refused(await k.hold(k.d.scanner.headers, 'no-such-id'));
    expect((await k.hold(k.d.scanner.headers)).status).toBe(200);
  });

  it('is refused for another org and another mode', async () => {
    const k = await keying();
    const ctx = { ...createServiceContext(h.f.kit.env), clock: h.f.kit.clock };
    const viewer = { orgId: h.f.kit.org.id, mode: 'live' as const, scannerId: k.d.scanner.id };
    expect((await tagHoldOf(ctx, viewer, k.holdId, k.uid)).id).toBe(k.holdId);
    await expect(tagHoldOf(ctx, { ...viewer, orgId: 'org-b' }, k.holdId, k.uid)).rejects.toThrow();
    await expect(tagHoldOf(ctx, { ...viewer, mode: 'test' }, k.holdId, k.uid)).rejects.toThrow();
  });

  it('is refused for a keying that is not started, a non-live job or an expired keying', async () => {
    const failed = await keying();
    await run(h.db(), "UPDATE nfc_tag_keying SET status = 'failed' WHERE id = ?", [failed.holdId]);
    await refused(await failed.hold(failed.d.scanner.headers));
    const ended = await keying();
    await run(
      h.db(),
      "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'device' WHERE id = ?",
      [h.f.kit.clock.now(), ended.jobId],
    );
    await refused(await ended.hold(ended.d.scanner.headers));
    const late = await keying();
    h.f.kit.clock.advance(HOLD_TTL_MS + 1);
    await refused(await late.hold(late.d.scanner.headers));
  });

  it('leaves the next steps refused until a program starts', async () => {
    const k = await keying();
    expect((await k.hold(k.d.scanner.headers)).status).toBe(200);
    const post = (path: string, body: unknown) => h.f.kit.post(k.d.scanner.headers, path, body);
    const auth = await post(`/tag-programs/${k.holdId}/auth`, { auth2: '00' });
    expect(auth.status).toBeGreaterThanOrEqual(400);
    const result = await post(`/tag-programs/${k.holdId}/result`, {
      jobId: k.jobId,
      responses: [],
      readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: 'x' } },
    });
    expect(result.status).toBeGreaterThanOrEqual(400);
    const other = h.sim();
    const body = await h.hello(other, 'builtin', 'blank', k.jobId);
    const start = await post('/tag-programs', { ...body, jobId: k.jobId, keyingId: k.holdId });
    expect(start.status).toBeGreaterThanOrEqual(400);
    const row = await h.f.kit.get(
      { ...k.d.scanner.headers, [TAG_HOLD_UID_HEADER]: k.uid },
      `/tags/writes/${k.holdId}/hold`,
    );
    expect(((await row.json()) as Hold).challenge).toBeUndefined();
  });
});
