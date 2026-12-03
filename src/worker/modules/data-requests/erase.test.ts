import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { readReceipts } from '../retention/receipt-service.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { runErase, sweepErasures } from './jobs.ts';

let fake: TenantTestAuth;
let tpl: string;
let send: (method: string, path: string, body?: unknown) => Promise<Response>;
const q = () => `orgId=${kit.org.id}`;
const db = () => kit.env.DB;
const email = (n: string) => `${n}-${kit.org.id.slice(-6)}@example.test`;
const job = () => jobCtxOf(kit);

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  send = (method, path, body) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}`,
        {
          method,
          headers: { ...fake.admin(), 'content-type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        kit.env,
      ),
    );
});

/** A pass for `who`, an erasure filed and approved for them. */
async function approved(who: string) {
  const pass = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who });
  const made = (await (
    await send('POST', `/data-requests?${q()}`, {
      kind: 'erasure',
      contactEmail: who,
      verifiedBy: 'in_person',
      note: 'asked',
    })
  ).json()) as { id: string; rowVersion: number };
  await send('POST', `/data-requests/${made.id}/approve?${q()}`, { rowVersion: made.rowVersion });
  return { id: made.id, pass };
}

const hold = (passId: string | null) =>
  run(
    db(),
    "INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at) VALUES (?, ?, ?, 'platform', 'p', 'r', 1)",
    [kit.fx.ids.id(), kit.org.id, passId],
  );
const request = (id: string) =>
  first<{
    state: string;
    phase: string | null;
    contact_email: string | null;
    note: string | null;
    closed_by: string | null;
    erased_counts: string | null;
  }>(
    db(),
    'SELECT state, phase, contact_email, note, closed_by, erased_counts FROM data_requests WHERE id = ?',
    [id],
  );
const passRow = (id: string) =>
  first<{ id: string }>(db(), 'SELECT id FROM passes WHERE id = ?', [id]);
const marks = (id: string) =>
  all<{ phase: string; pass_id: string | null }>(
    db(),
    'SELECT phase, pass_id FROM data_request_passes WHERE request_id = ?',
    [id],
  );

describe('erasure job', () => {
  it('erases the passes, writes one receipt and closes the request without the email', async () => {
    const { id, pass } = await approved(email('erase'));
    expect(kit.queue.sent.some((m) => (m as { requestId?: string }).requestId === id)).toBe(true);
    await runErase(job(), id);
    expect(await passRow(pass.id)).toBeNull();
    expect(await marks(id)).toEqual([{ phase: 'deleted', pass_id: null }]);
    expect(await request(id)).toMatchObject({
      state: 'done',
      contact_email: null,
      note: null,
      closed_by: 'system',
    });
    const chain = (await readReceipts(job(), kit.org.id, 'erasure')).filter(
      (r) => r.receipt.requestId === id,
    );
    expect(chain).toHaveLength(1);
    expect(chain[0]?.receipt).toMatchObject({ kind: 'erasure', deleted: 1 });
    await runErase(job(), id);
    expect(
      (await readReceipts(job(), kit.org.id, 'erasure')).filter((r) => r.receipt.requestId === id),
    ).toHaveLength(1);
  });

  it('parks the request on a hold, skips the held pass and resumes when it is released', async () => {
    const { id, pass } = await approved(email('hold'));
    await hold(pass.id);
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'on_hold' });
    expect(await passRow(pass.id)).not.toBeNull();
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'on_hold' });
    await run(db(), 'UPDATE retention_holds SET released_at = 2 WHERE pass_id = ?', [pass.id]);
    kit.queue.sent.length = 0;
    await sweepErasures({ ...job(), clock: { now: () => 15 * 60_000 } } as never);
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'done' });
    expect(await passRow(pass.id)).toBeNull();
  });

  it('counts a pass already gone as erased', async () => {
    const { id, pass } = await approved(email('gone'));
    await run(db(), 'DELETE FROM passes WHERE id = ?', [pass.id]);
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'done' });
  });
});
