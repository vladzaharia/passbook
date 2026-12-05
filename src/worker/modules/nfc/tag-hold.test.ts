import { beforeAll, describe, expect, it } from 'vitest';
import {
  parseTagHold,
  TAG_HOLD_MAX_WINDOW_MS,
  TAG_HOLD_UID_HEADER,
  verifyTagHold,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { run } from '../../platform/db.ts';
import { writeKit } from './tag-write-test-fixtures.ts';
import { WRITE_HOLD_MS } from './tag-writes.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
let other: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
  other = await k.staffed('manager');
});

const hold = (headers: Record<string, string>, id: string, uid?: string, query = '') =>
  k.f.kit.get(
    uid === undefined ? headers : { ...headers, [TAG_HOLD_UID_HEADER]: uid },
    `/tags/writes/${id}/hold${query}`,
  );
const startWrite = async (uid: string, over: Record<string, unknown> = {}) => {
  const p = await k.f.pass();
  const res = await k.start(mgr, p.pass.id, k.ntag(uid), over);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await k.j(res)).id;
};
const plain404 = async (r: Response) => {
  expect(r.status).toBe(404);
  const { requestId: _, ...b } = (await r.json()) as { code: string; requestId?: string };
  expect(b.code).toBe('TAG_NOT_FOUND');
  return JSON.stringify(b);
};

describe('a write hold', () => {
  it('answers a live hold of this scanner, in either case of the UID', async () => {
    const uid = k.uidOf();
    const id = await startWrite(uid);
    for (const header of [uid, uid.toUpperCase()]) {
      const r = await hold(mgr.headers, id, header);
      expect(r.status, await r.clone().text()).toBe(200);
      const body = parseTagHold(await r.json());
      expect(body).toMatchObject({ id, intent: 'write', lock: 'none', state: 'started' });
      expect(
        body && verifyTagHold(body, { id, intent: 'write', uid }, k.f.kit.clock.now()),
      ).toMatchObject({
        ok: true,
        lock: 'none',
      });
    }
  });

  it('carries the planned lock', async () => {
    const uid = k.uidOf();
    const p = await k.f.pass();
    const res = await k.start(mgr, p.pass.id, k.ntag(uid), { lock: 'password' });
    const id = (await k.j(res)).id;
    const r = await hold(mgr.headers, id, uid);
    expect(r.status).toBe(200);
    const text = JSON.stringify(await r.json());
    expect(text).toContain('"lock":"password"');
    expect(text).not.toMatch(/pwd|pack|password":\{/);
  });

  it('is the same 404 for every other case', async () => {
    const uid = k.uidOf();
    const id = await startWrite(uid);
    const bodies = new Set<string>();
    const add = async (r: Response) => bodies.add(await plain404(r));
    await add(await hold(mgr.headers, id)); // no header
    await add(await hold(mgr.headers, id, 'zz11')); // malformed
    await add(await hold(mgr.headers, id, k.uidOf())); // another tag
    await add(await hold(other.headers, id, uid)); // another scanner
    await add(await hold(mgr.headers, '01900000-0000-7000-8000-000000000000', uid)); // unknown
    await add(await hold(mgr.headers, 'not-an-id', uid));
    // A Console session scoped to the hold's org.
    await add(await hold(k.f.kit.admin(), id, uid, `?orgId=${k.f.kit.org.id}&timeZone=UTC`));
    await add(await hold((await k.f.kit.scanner({ mode: 'test' })).headers, id, uid)); // another mode
    // A bearer terminal has no staff-device hold.
    await add(await hold((await k.f.kit.scanner({ kind: 'terminal' })).headers, id, uid));
    expect(bodies.size).toBe(1);
  });

  it('is 404 once expired, aborted or completed', async () => {
    const uid = k.uidOf();
    const id = await startWrite(uid);
    expect((await hold(mgr.headers, id, uid)).status).toBe(200);
    k.f.kit.clock.advance(WRITE_HOLD_MS + 1);
    await plain404(await hold(mgr.headers, id, uid));
    k.f.kit.clock.advance(-(WRITE_HOLD_MS + 1));
    const u2 = k.uidOf();
    const id2 = await startWrite(u2);
    await k.abort(mgr, id2);
    await plain404(await hold(mgr.headers, id2, u2));
    const u3 = k.uidOf();
    const p = await k.f.pass();
    const s = await k.j(await k.start(mgr, p.pass.id, k.ntag(u3)));
    await k.complete(mgr, s.id, k.ntag(u3, { ndef: s.payload }));
    await plain404(await hold(mgr.headers, s.id, u3));
  });
});

describe('a write hold, limits', () => {
  it('is 404 for a Console session acting through its admin setup scanner', async () => {
    const s = (await k.staffed('manager')) as Awaited<ReturnType<typeof k.staffed>> & {
      id: string;
    };
    await run(
      k.db(),
      `INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id)
       VALUES (?, ?, 'live', 1, 'admin-1')`,
      [s.id, k.f.kit.org.id],
    );
    const uid = k.uidOf();
    const p = await k.f.pass();
    const res = await k.start(s, p.pass.id, k.ntag(uid));
    const id = (await k.j(res)).id;
    expect((await hold(s.headers, id, uid)).status).toBe(200);
    const q = `?orgId=${k.f.kit.org.id}&setupId=${s.id}&timeZone=UTC`;
    await plain404(await hold(k.f.kit.admin(), id, uid, q));
  });

  it('caps expiresAt at the hold window', async () => {
    const uid = k.uidOf();
    const id = await startWrite(uid);
    await run(k.db(), 'DROP TRIGGER nfc_tag_writes_update'); // expires_at is fixed in production; the cap is the route's
    await run(k.db(), 'UPDATE nfc_tag_writes SET expires_at = ? WHERE id = ?', [
      k.f.kit.clock.now() + 10 * 60_000,
      id,
    ]);
    const body = parseTagHold(await (await hold(mgr.headers, id, uid)).json());
    expect(body?.expiresAt).toBe(k.f.kit.clock.now() + TAG_HOLD_MAX_WINDOW_MS);
  });
});
