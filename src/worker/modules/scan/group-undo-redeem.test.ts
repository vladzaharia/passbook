import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { act, kit, out, tpl } from './act-test-fixtures.ts';
import {
  body,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

/** A door device checked a bundle in; the undo is past its window; a manager's device approved it. */
async function approved() {
  const passes = [
    await kit.scanPass(tpl, {}),
    await kit.scanPass(tpl, {}),
    await kit.scanPass(tpl, {}),
  ];
  const bundle = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO bundles (id, org_id, mode, name, token, created_at) VALUES (?, ?, 'live', 'Family', ?, ?)`,
    [bundle, kit.org.id, `h1:${kit.fx.ids.token()}`, kit.clock.now()],
  );
  for (const [i, p] of passes.entries())
    await run(
      kit.env.DB,
      'INSERT INTO bundle_passes (bundle_id, pass_id, position) VALUES (?, ?, ?)',
      [bundle, p.id, i],
    );
  const first1 = passes[0] as (typeof passes)[number];
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
  const answerer = await s.device('scan');
  await s.bind(answerer, 'manager');
  const done = await out(
    await act(s.first.headers, codeOf(first1), { group: 'bundle', idempotencyKey: key() }),
  );
  const scanId = done.scanId as string;
  kit.clock.advance(11 * 60_000);
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, { kind: 'approval', topic: 'undo', undo: { scanId } }),
  );
  await run(
    kit.env.DB,
    'UPDATE scanners SET staff_confirmed_at = ?, staff_seen_at = ? WHERE id = ?',
    [kit.clock.now(), kit.clock.now(), answerer.id],
  );
  expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
    200,
  );
  return { s, request, scanId, passes };
}

const live = async (ids: string[]) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      `SELECT COUNT(*) n FROM scans WHERE pass_id IN (${ids.map(() => '?').join(',')})
         AND outcome = 'ok' AND action_kind = 'check_in' AND undone_by IS NULL`,
      ids,
    )
  )?.n;

describe('redeeming an approved group undo', () => {
  it('undoes every member and spends the request once', async () => {
    const { s, request, scanId, passes } = await approved();
    const ids = passes.map((p) => p.id);
    expect(await live(ids)).toBe(3);
    const res = await kit.post(s.first.headers, `/scans/${scanId}/undo`, {
      idempotencyKey: key(),
      approval: { requestId: request.id },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await live(ids)).toBe(0);
    const row = await first<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM scan_help_requests WHERE id = ?',
      [request.id],
    );
    expect(row?.state).toBe('used');
  });
});
