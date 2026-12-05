import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  parseTagHold,
  TAG_HOLD_UID_HEADER,
  verifyTagHold,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { run } from '../../platform/db.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { tagRef } from './tag-ref.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
vi.mock('./program-relay.ts', async (orig) => {
  const m = await orig<typeof import('./program-relay.ts')>();
  return { ...m, scannerProgramAuthority: vi.fn(m.scannerProgramAuthority) };
});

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
});
