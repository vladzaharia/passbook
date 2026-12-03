import { beforeAll, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { bk, fixture, opened, rowOf, setupOverrides } from './override-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupOverrides);

type Fx = Awaited<ReturnType<typeof fixture>>;

/** An override granted for the fixture's act. */
async function granted(f: Fx) {
  const o = await opened(f);
  const res = await f.confirm(o.challenge, await f.tap());
  expect(res.status, await res.clone().text()).toBe(200);
  return o.challenge;
}

const actWith = (f: Fx, overrideId: string, over: Record<string, unknown> = {}) =>
  bk.kit.post(f.device.headers, '/actions', {
    ...f.act,
    idempotencyKey: key(),
    approval: { overrideId },
    ...over,
  });

const body = async (res: Response) => (await res.json()) as { code?: string; outcome?: string };
const scanCount = () =>
  first<{ n: number }>(bk.db, "SELECT count(*) AS n FROM scans WHERE state = 'done'", []).then(
    (r) => r?.n ?? 0,
  );

describe('an override is spent by the action it was opened for', () => {
  it('commits the action, records the approver and spends the grant; the requester does not move', async () => {
    const f = await fixture();
    const id = await granted(f);
    const device = await all(bk.db, 'SELECT * FROM scanners WHERE id = ?', [f.device.id]);
    const staff = await all(bk.db, 'SELECT * FROM scan_staff WHERE id = ?', [f.requester.id]);
    const res = await actWith(f, id);
    expect(res.status, await res.clone().text()).toBe(200);
    const scan = await first<{ id: string; approved_by: string }>(
      bk.db,
      'SELECT id, approved_by FROM scans WHERE approved_by IS NOT NULL AND scanner_id = ? ORDER BY rowid DESC',
      [f.device.id],
    );
    expect(scan?.approved_by).toBe(f.approver.id);
    expect(await rowOf(id)).toMatchObject({ state: 'used' });
    expect(
      await first(bk.db, 'SELECT used_scan_id FROM scan_overrides WHERE id = ?', [id]),
    ).toEqual({ used_scan_id: scan?.id });
    const audit = await first<{ detail: string }>(
      bk.db,
      "SELECT detail FROM audit_log WHERE action = 'scan.approval.decided' AND target_id = ?",
      [scan?.id ?? ''],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({
      via: 'badge',
      approverStaffId: f.approver.id,
      overrideId: id,
    });
    expect(await all(bk.db, 'SELECT * FROM scanners WHERE id = ?', [f.device.id])).toEqual(device);
    expect(await all(bk.db, 'SELECT * FROM scan_staff WHERE id = ?', [f.requester.id])).toEqual(
      staff,
    );
  });

  it('cannot authorise a second action: the same override twice writes nothing the second time', async () => {
    const f = await fixture();
    const id = await granted(f);
    expect((await actWith(f, id)).status).toBe(200);
    const before = await scanCount();
    const again = await actWith(f, id);
    expect(again.status).toBe(409);
    expect((await body(again)).code).toBe('APPROVAL_GRANT_INVALID');
    expect(await scanCount()).toBe(before);
  });

  it('cannot be used for a different scan: another value refuses and the grant stays unspent', async () => {
    const f = await fixture();
    const id = await granted(f);
    const before = await scanCount();
    const res = await actWith(f, id, { value: 'Bronze' });
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('APPROVAL_GRANT_INVALID');
    expect(await scanCount()).toBe(before);
    expect(await rowOf(id)).toMatchObject({ state: 'granted' });
  });

  it('a grant for an act does not undo', async () => {
    const f = await fixture();
    const id = await granted(f);
    const res = await bk.kit.post(f.device.headers, `/scans/${bk.kit.fx.ids.id()}/undo`, {
      idempotencyKey: key(),
      approval: { overrideId: id },
    });
    expect([404, 409]).toContain(res.status);
    expect(await rowOf(id)).toMatchObject({ state: 'granted' });
  });

  it('an expired grant refuses and writes nothing', async () => {
    const f = await fixture();
    const id = await granted(f);
    bk.kit.clock.advance(10 * 60_000);
    const before = await scanCount();
    const res = await actWith(f, id);
    expect(res.status).toBe(409);
    expect((await body(res)).code).toBe('APPROVAL_GRANT_INVALID');
    expect(await scanCount()).toBe(before);
  });
});
