import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { act, kit, out, tpl } from './act-test-fixtures.ts';
import {
  body,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

/** A door device checked a pass in; the undo is past its window; a manager's device approved it. */
async function approved() {
  const pass = await kit.scanPass(tpl, {});
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
  const answerer = await s.device('scan');
  await s.bind(answerer, 'manager');
  const done = await out(await act(s.first.headers, codeOf(pass)));
  expect(done.kind).toBe('ok');
  const scanId = done.scanId as string;
  kit.clock.advance(11 * 60_000);
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, {
      kind: 'approval',
      topic: 'undo',
      undo: { scanId },
    }),
  );
  await run(
    kit.env.DB,
    'UPDATE scanners SET staff_confirmed_at = ?, staff_seen_at = ? WHERE id = ?',
    [kit.clock.now(), kit.clock.now(), answerer.id],
  );
  expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
    200,
  );
  const redeem = (over: Record<string, unknown> = {}, headers = s.first.headers) =>
    kit.post(headers, `/scans/${scanId}/undo`, {
      idempotencyKey: key(),
      approval: { requestId: request.id },
      ...over,
    });
  return { s, request, redeem, scanId };
}
const helpRow = (id: string) =>
  first<{ state: string; used_scan_id: string | null }>(
    kit.env.DB,
    'SELECT state, used_scan_id FROM scan_help_requests WHERE id = ?',
    [id],
  );
const undone = (scanId: string) =>
  first<{ undone_by: string | null }>(kit.env.DB, 'SELECT undone_by FROM scans WHERE id = ?', [
    scanId,
  ]);

describe('redeeming an approved undo request', () => {
  it('undoes once and spends the request', async () => {
    const { request, redeem, scanId } = await approved();
    const res = await redeem();
    expect(res.status).toBe(200);
    const row = await helpRow(request.id);
    expect(row?.state).toBe('used');
    expect((await undone(scanId))?.undone_by).toBe(row?.used_scan_id);
  });

  it('a second undo with the spent request is refused', async () => {
    const { redeem } = await approved();
    expect((await redeem()).status).toBe(200);
    const again = await redeem({ idempotencyKey: key() });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it("another device cannot spend this device's request", async () => {
    const { s, request, redeem, scanId } = await approved();
    const other = await s.device('scan');
    await s.bind(other, 'door');
    const res = await redeem({}, other.headers);
    expect(res.status).toBe(403);
    expect((await helpRow(request.id))?.state).toBe('approved');
    expect((await undone(scanId))?.undone_by).toBeNull();
  });

  it('an expired grant is refused', async () => {
    const { request, redeem } = await approved();
    kit.clock.advance(61_000);
    const res = await redeem();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(request.id))?.state).toBe('approved');
  });

  it('a demoted approver voids it', async () => {
    const { request, redeem } = await approved();
    const row = await first<{ decided_by_staff_id: string }>(
      kit.env.DB,
      'SELECT decided_by_staff_id FROM scan_help_requests WHERE id = ?',
      [request.id],
    );
    await run(kit.env.DB, "UPDATE scan_staff SET role = 'door' WHERE id = ?", [
      row?.decided_by_staff_id as string,
    ]);
    expect(await code(await redeem())).toBe('APPROVAL_GRANT_INVALID');
  });

  it('race: two redeems at once spend it exactly once', async () => {
    const { request, redeem, scanId } = await approved();
    const both = await Promise.all([redeem(), redeem({ idempotencyKey: key() })]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await helpRow(request.id))?.state).toBe('used');
    const n = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE undoes = ?',
      [scanId],
    );
    expect(n?.n).toBe(1);
  });

  it('race: expiry first refuses, a redeem in time spends it', async () => {
    const late = await approved();
    await run(kit.env.DB, 'UPDATE scan_help_requests SET grant_expires_at = ? WHERE id = ?', [
      kit.clock.now() - 1,
      late.request.id,
    ]);
    expect(await code(await late.redeem())).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(late.request.id))?.state).toBe('approved');
    const timely = await approved();
    expect((await timely.redeem()).status).toBe(200);
    await run(kit.env.DB, 'UPDATE scan_help_requests SET grant_expires_at = ? WHERE id = ?', [
      kit.clock.now() - 1,
      timely.request.id,
    ]);
    expect((await helpRow(timely.request.id))?.state).toBe('used');
  });
});
