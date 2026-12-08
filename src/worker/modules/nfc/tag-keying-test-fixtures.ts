import { expect } from 'vitest';
import { TAG_HOLD_UID_HEADER } from '../../../shared/contracts/nfc-tag-writes.ts';
import { run } from '../../platform/db.ts';
import { programTag } from './ntag424/sim/program.ts';
import type { Ntag424Sim } from './ntag424/sim/tag.ts';
import { httpPort } from './program-relay-http-test-fixtures.ts';
import type { RelayHarness } from './program-relay-test-fixtures.ts';

const SOURCE = {
  source: 'builtin',
  transport: 'nfc',
  tiers: ['secure'],
  lockable: false,
  program: true,
  holdVerified: true,
  keying: true,
};

/** A device (the harness must be `relayHarness({ pageKeying: true })`) and a device whose report names a keying source. */
export async function keyingDevice(
  h: RelayHarness,
  over: { sources?: unknown[]; staff?: 'manager' | 'desk' | null } = {},
) {
  const d = await h.device({
    report: 'android',
    ...(over.staff !== undefined ? { staff: over.staff } : {}),
  });
  await run(
    h.db(),
    `INSERT INTO nfc_tag_device_caps (org_id, mode, scanner_id, caps_json, reported_at)
     VALUES (?, 'live', ?, ?, ?)`,
    [
      h.f.kit.org.id,
      d.scanner.id,
      JSON.stringify({ sources: over.sources ?? [SOURCE] }),
      h.f.kit.clock.now(),
    ],
  );
  return d;
}

/** A live `key` job of the device on the harness keyset, as an `nfc:keys` key made it. */
export async function keyJob(h: RelayHarness, scannerId: string, count = 1) {
  const creator = await h.key();
  const id = h.f.kit.fx.ids.id();
  await run(
    h.db(),
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id,
       created_by_name, creator_epoch, keyset_id, binding, lock, target_count, created_at)
     VALUES (?, ?, 'live', 'key', 'pending', ?, 'api_key', ?, 'key', ?, ?, NULL, 'none', ?, ?)`,
    [
      id,
      h.f.kit.org.id,
      scannerId,
      creator.id,
      JSON.stringify({
        kind: 'api_key',
        keyId: creator.id,
        scope: 'nfc:keys',
        orgAccessRevision: 1,
      }),
      h.f.keyset.id,
      count,
      h.f.kit.clock.now(),
    ],
  );
  return id;
}

/** Step 2 of a key job: `/keyings` with the tag's own answers. */
export async function startKeying(
  h: RelayHarness,
  headers: Record<string, string>,
  jobId: string,
  sim: Ntag424Sim,
  transport = 'builtin',
) {
  const { idem, uid, version, sig } = await h.hello(sim, transport);
  return h.f.kit.post(headers, `/tag-jobs/${jobId}/keyings`, {
    idem,
    uid,
    version,
    sig,
    transport,
  });
}

/** The whole key step: keying, then the program under it. */
export async function keyTag(
  h: RelayHarness,
  d: Awaited<ReturnType<typeof keyingDevice>>,
  jobId: string,
  sim: Ntag424Sim,
  transport = 'builtin',
  /** Lose the tag this many commands into the hold (the caller expects a `TagLostError`). */
  tearAfter?: number,
) {
  const r = await startKeying(h, d.scanner.headers, jobId, sim, transport);
  const keying = (await r.json()) as { holdId: string };
  // As perform-key does: the hold is fetched after `keyings` and before part 1, with no bind yet.
  const { uid } = await h.hello(sim, transport);
  const pre = await h.f.kit.get(
    { ...d.scanner.headers, [TAG_HOLD_UID_HEADER]: uid },
    `/tags/writes/${keying.holdId}/hold`,
  );
  expect(pre.status, await pre.clone().text()).toBe(200);
  expect(await pre.json()).toMatchObject({
    id: keying.holdId,
    intent: 'program',
    purpose: 'blank',
  });
  const post = (path: string, body: unknown) => h.f.kit.post(d.scanner.headers, path, body);
  const inner = httpPort(post, { transport, jobId, extra: { keyingId: keying.holdId } });
  // A key job's result names the job; the server takes the bind from the job row.
  const port = {
    ...inner,
    result: async (id: string, req: Parameters<typeof inner.result>[1]) => {
      const r = await post(`/tag-programs/${id}/result`, {
        jobId,
        responses: req.responses,
        readback: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: req.url } },
        ...(req.prove ? { prove: req.prove } : {}),
      });
      if (!r.ok) throw new Error(`result ${r.status} ${JSON.stringify(await r.json())}`);
      return r.json();
    },
  } as typeof inner;
  if (tearAfter) sim.tearAt(sim.commands + tearAfter, 'after');
  await programTag(h.f.sendOf(sim), port, 'blank');
  return keying.holdId;
}
