import { beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, linkToken, makeScanStaff } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from '../scan/badge-storage-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';

let b: BadgeKit;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  b = await badgeKit();
  app = createApp({ stores: fakeAuth(ORIGIN).stores, clock: b.kit.clock });
});

const count = async (sql: string, passId: string) =>
  (await first<{ n: number }>(b.db, sql, [passId]))?.n;
const uses = (id: string) =>
  count('SELECT count(*) AS n FROM pass_link_uses WHERE pass_id = ?', id);
const downloads = (id: string) =>
  count("SELECT count(*) AS n FROM pass_events WHERE pass_id = ? AND kind = 'pass.downloaded'", id);

const call = (path: string, method: 'GET' | 'POST') =>
  app.request(`${ORIGIN}${path}`, { method, headers: { origin: ORIGIN } }, b.kit.env);

const patchJson = (passId: string, patch: Record<string, unknown>) =>
  run(
    b.db,
    'UPDATE pass_versions SET pass_json = json_patch(COALESCE(pass_json, ?), ?) WHERE pass_id = ?',
    ['{}', JSON.stringify(patch), passId],
  );

const states: [string, (passId: string) => Promise<unknown>][] = [
  ['voided', (id) => patchJson(id, { voided: true })],
  ['past its expiration date', (id) => patchJson(id, { expirationDate: '2000-01-01T00:00:00Z' })],
  ['removed', (id) => run(b.db, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [id])],
  [
    'without a stored version',
    (id) => run(b.db, 'UPDATE pass_versions SET pass_json = NULL WHERE pass_id = ?', [id]),
  ],
  [
    'in a suspended org',
    () => run(b.db, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [b.kit.org.id]),
  ],
];

describe('the pass file follows the page', () => {
  it.each(['GET', 'POST'] as const)('%s serves an active pass', async (method) => {
    const pass = await b.pass();
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'desk' });
    await b.link(staff.id, pass.id);
    const path = `/p/${await linkToken(b.kit.env, pass)}/pass.pkpass`;
    const res = await call(path, method);
    // GET answers the confirm page for a linked pass; POST delivers the file.
    expect(res.status).toBe(200);
    await res.arrayBuffer();
  });

  it('spends exactly one link use on a successful download of an active pass', async () => {
    const pass = await b.pass();
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'desk' });
    await b.link(staff.id, pass.id);
    const res = await call(`/p/${await linkToken(b.kit.env, pass)}/pass.pkpass`, 'POST');
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    expect(await uses(pass.id)).toBe(1);
  });

  describe.each(states)('a pass that is %s', (_name, apply) => {
    it.each(['GET', 'POST'] as const)(
      '%s answers the page not-found and spends nothing',
      async (method) => {
        const pass = await b.pass();
        const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'desk' });
        await b.link(staff.id, pass.id);
        const path = `/p/${await linkToken(b.kit.env, pass)}/pass.pkpass`;
        const page = await app.request(
          `${ORIGIN}/p/${await linkToken(b.kit.env, pass)}`,
          {},
          b.kit.env,
        );
        expect(page.status).toBe(200);
        await page.arrayBuffer();
        await apply(pass.id);
        const res = await call(path, method);
        if (_name === 'in a suspended org') expect(res.status).toBe(404);
        else await expectProblem(res, 404, 'PASS_NOT_FOUND');
        expect(await uses(pass.id)).toBe(0);
        expect(await downloads(pass.id)).toBe(0);
      },
    );
  });
});
