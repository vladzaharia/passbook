import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  parseTagHold,
  TAG_HOLD_MAX_WINDOW_MS,
  TAG_HOLD_UID_HEADER,
  verifyTagHold,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { run } from '../../platform/db.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { bytesToHex } from './sun.ts';
import { tagRef } from './tag-ref.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));

const plain404 = async (r: Response) => {
  expect(r.status).toBe(404);
  expect(((await r.json()) as { code: string }).code).toBe('TAG_NOT_FOUND');
};

describe('a program hold', () => {
  let h: RelayHarness;
  beforeAll(async () => {
    h = await relayHarness();
    // A scanner's hold is a rekey; the fixture starts through a key, so the row is handed to the scanner.
    await run(h.db(), 'DROP TRIGGER nfc_tag_programs_update');
  });
  const get = (headers: Record<string, string>, id: string, uid?: string) =>
    h.f.kit.get(
      uid === undefined ? headers : { ...headers, [TAG_HOLD_UID_HEADER]: uid },
      `/tags/writes/${id}/hold`,
    );

  it('answers this scanner with intent program and no lock, and refuses an API key`s hold', async () => {
    const d = await h.device();
    const sim = h.sim();
    const body = await h.hello(sim, 'usb');
    const r0 = await h.call((await h.key()).headers, '/tag-programs', body);
    const id = ((await r0.json()) as { id: string }).id;
    await plain404(await get(d.scanner.headers, id, body.uid)); // the key's, not this scanner's
    await run(h.db(), 'UPDATE nfc_tag_programs SET actor_key = ? WHERE id = ?', [
      `scanner:${d.scanner.id}`,
      id,
    ]);
    const r = await get(d.scanner.headers, id, body.uid);
    expect(r.status, await r.clone().text()).toBe(200);
    const hold = parseTagHold(await r.json());
    expect(hold).toMatchObject({ id, intent: 'program', lock: 'none' });
    expect(
      hold && verifyTagHold(hold, { id, intent: 'program', uid: body.uid }, h.f.kit.clock.now()).ok,
    ).toBe(true);
    await plain404(await get(d.scanner.headers, id, '04ffffffffffff'));
    expect(await tagRef(h.f.kit.env, h.f.kit.org.id, 'live', body.uid)).toBeTruthy();
    await run(
      h.db(),
      "UPDATE nfc_tag_programs SET state = 'failed', step = 'auth', sess_kek_version = NULL, sess_iv = NULL, sess_wrapped_dek = NULL, sess_ciphertext = NULL WHERE id = ?",
      [id],
    );
    await plain404(await get(d.scanner.headers, id, body.uid));
  });

  /** A started program handed to this scanner, as the first test does. */
  async function owned(purpose: 'blank' | 'rekey') {
    const d = await h.device();
    const body = await h.hello(h.sim(), 'usb');
    const r0 = await h.call((await h.key()).headers, '/tag-programs', body);
    const id = ((await r0.json()) as { id: string }).id;
    await run(h.db(), 'DROP TRIGGER IF EXISTS nfc_tag_programs_update'); // storage is isolated per test
    // A rekey needs a keyed tag first; the purpose is set on the row, the route reads only the row.
    await run(h.db(), 'UPDATE nfc_tag_programs SET actor_key = ?, purpose = ? WHERE id = ?', [
      `scanner:${d.scanner.id}`,
      purpose,
      id,
    ]);
    return { d, body, id };
  }
  const state = (id: string, sql: string, ...args: (string | number)[]) =>
    run(h.db(), `UPDATE nfc_tag_programs SET ${sql} WHERE id = ?`, [...args, id]);

  it('maps purpose rekey, and omits it for blank', async () => {
    const rekey = await owned('rekey');
    const a = parseTagHold(
      await (await get(rekey.d.scanner.headers, rekey.id, rekey.body.uid)).json(),
    );
    expect(a?.purpose).toBe('rekey');
    const blank = await owned('blank');
    const b = parseTagHold(
      await (await get(blank.d.scanner.headers, blank.id, blank.body.uid)).json(),
    );
    expect(b).not.toBeNull();
    expect(b).not.toHaveProperty('purpose');
  });

  it('serves a scripted program as started', async () => {
    const p = await owned('rekey');
    await state(
      p.id,
      "state = 'scripted', step = 'result', kek_version = 1, released_by = 'test', iv = zeroblob(12), wrapped_dek = zeroblob(60), ciphertext = zeroblob(96)",
    );
    const r = await get(p.d.scanner.headers, p.id, p.body.uid);
    expect(r.status, await r.clone().text()).toBe(200);
    expect(parseTagHold(await r.json())).toMatchObject({ state: 'started' });
  });

  it('caps expiresAt, and is 404 past it', async () => {
    const p = await owned('rekey');
    const now = h.f.kit.clock.now();
    await state(p.id, 'expires_at = ?', now + 10 * 60_000);
    const hold = parseTagHold(await (await get(p.d.scanner.headers, p.id, p.body.uid)).json());
    expect(hold?.expiresAt).toBe(now + TAG_HOLD_MAX_WINDOW_MS);
    await state(p.id, 'expires_at = ?', now + 1_000);
    expect((await get(p.d.scanner.headers, p.id, p.body.uid)).status).toBe(200);
    h.f.kit.clock.advance(1_001);
    await plain404(await get(p.d.scanner.headers, p.id, p.body.uid));
  });

  describe('a rekey job before its program starts (NX9h)', () => {
    /** A keyed tag, a device and a live rekey job of that device for the tag. */
    async function pending() {
      const sim = h.sim();
      await h.f.finish(sim, h.f.port(await h.f.authority()));
      const d = await h.device();
      const jobId = await h.rekeyJob(d.scanner.id, sim);
      return { d, jobId, uid: bytesToHex(sim.tag.uid as Uint8Array), sim };
    }

    it('is served from the job row as a rekey program hold, with no lock', async () => {
      const p = await pending();
      const r = await get(p.d.scanner.headers, p.jobId, p.uid);
      expect(r.status, await r.clone().text()).toBe(200);
      const hold = parseTagHold(await r.json());
      expect(hold).toMatchObject({
        id: p.jobId,
        intent: 'program',
        purpose: 'rekey',
        lock: 'none',
      });
      expect(
        hold &&
          verifyTagHold(hold, { id: p.jobId, intent: 'program', uid: p.uid }, h.f.kit.clock.now())
            .ok,
      ).toBe(true);
    });

    it('is the same 404 for another tag, another device, an ended job and an unknown id', async () => {
      const p = await pending();
      await plain404(await get(p.d.scanner.headers, p.jobId, '04ffffffffffff'));
      const other = await h.device();
      await plain404(await get(other.scanner.headers, p.jobId, p.uid));
      await plain404(await get(p.d.scanner.headers, h.f.kit.fx.ids.id(), p.uid));
      await run(
        h.db(),
        "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system' WHERE id = ?",
        [h.f.kit.clock.now(), p.jobId],
      );
      await plain404(await get(p.d.scanner.headers, p.jobId, p.uid));
    });
  });
});
