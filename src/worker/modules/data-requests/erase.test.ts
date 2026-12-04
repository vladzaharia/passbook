import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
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
async function approved(who: string, extra = 0) {
  const pass = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who });
  const more = [];
  for (let i = 0; i < extra; i++)
    more.push(await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who }));
  const made = (await (
    await send('POST', `/data-requests?${q()}`, {
      kind: 'erasure',
      contactEmail: who,
      verifiedBy: 'in_person',
      note: 'asked',
    })
  ).json()) as { id: string; rowVersion: number };
  await send('POST', `/data-requests/${made.id}/approve?${q()}`, { rowVersion: made.rowVersion });
  return { id: made.id, pass, more };
}

/** The pass's file, put there when the fixture did not. */
async function objectKey(passId: string): Promise<string> {
  const row = await first<{ object_key: string }>(
    db(),
    'SELECT object_key FROM passes WHERE id = ?',
    [passId],
  );
  const key = row?.object_key ?? '';
  await kit.env.BUCKET.put(key, 'x');
  return key;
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
    expect(await marks(id)).toEqual([{ phase: 'scrubbed', pass_id: null }]);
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

  it('removes the pass, its child rows and every file, and clears scans', async () => {
    const { id, pass } = await approved(email('files'));
    const key = await objectKey(pass.id);
    expect(await kit.env.BUCKET.head(key)).not.toBeNull();
    await runErase(job(), id);
    expect(await kit.env.BUCKET.head(key)).toBeNull();
    for (const table of ['pass_versions', 'pass_assets', 'registrations'])
      expect(
        await first(db(), `SELECT 1 AS n FROM ${table} WHERE pass_id = ?`, [pass.id]),
      ).toBeNull();
    expect(await first(db(), 'SELECT 1 AS n FROM scans WHERE pass_id = ?', [pass.id])).toBeNull();
  });

  it('parks on an org-wide hold and finishes once it is released', async () => {
    const { id, pass } = await approved(email('orghold'));
    await hold(null);
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'on_hold' });
    expect(await passRow(pass.id)).not.toBeNull();
    await run(
      db(),
      'UPDATE retention_holds SET released_at = 2 WHERE org_id = ? AND pass_id IS NULL',
      [kit.org.id],
    );
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'done' });
  });

  it('erases the unheld passes before parking on a held one', async () => {
    const { id, pass, more } = await approved(email('mid'), 1);
    const other = more[0];
    await hold(pass.id);
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'on_hold' });
    expect(await passRow(pass.id)).not.toBeNull();
    expect(await passRow(other?.id ?? '')).toBeNull();
  });

  it('leaves a pass that changed hands since it was listed, and out of the receipt', async () => {
    const { id, pass } = await approved(email('moved'));
    // A transfer is refused outside its own flow, so the listed owner's fence is what changes.
    await run(db(), "UPDATE data_request_passes SET fence = 'someone-else' WHERE request_id = ?", [
      id,
    ]);
    await runErase(job(), id);
    expect(await passRow(pass.id)).not.toBeNull();
    expect(await request(id)).toMatchObject({ state: 'done' });
    const chain = (await readReceipts(job(), kit.org.id, 'erasure')).filter(
      (r) => r.receipt.requestId === id,
    );
    expect(chain[0]?.receipt).toMatchObject({ deleted: 0 });
  });

  it('resumes after the files fail to delete: no objects are left and one receipt is written', async () => {
    const { id, pass } = await approved(email('crash'));
    const key = await objectKey(pass.id);
    const spy = vi.spyOn(kit.env.BUCKET, 'delete').mockRejectedValueOnce(new Error('r2'));
    await runErase(job(), id);
    spy.mockRestore();
    expect(await passRow(pass.id)).toBeNull();
    expect(await request(id)).toMatchObject({ state: 'erasing' });
    await runErase(job(), id);
    expect(await kit.env.BUCKET.head(key)).toBeNull();
    expect(await request(id)).toMatchObject({ state: 'done' });
    const chain = (await readReceipts(job(), kit.org.id, 'erasure')).filter(
      (r) => r.receipt.requestId === id,
    );
    expect(chain).toHaveLength(1);
    expect(chain[0]?.receipt).toMatchObject({
      deleted: 1,
      refsDigest: await sha256Hex(
        (
          await all<{ pass_ref: string }>(
            db(),
            'SELECT pass_ref FROM data_request_passes WHERE request_id = ? ORDER BY pass_ref',
            [id],
          )
        )
          .map((r) => r.pass_ref)
          .join('\n'),
      ),
    });
  });

  it('sweeps an erasing request once its lease has ended, not before', async () => {
    const { id } = await approved(email('lease'));
    await run(db(), 'UPDATE data_requests SET erase_lease_until = ? WHERE id = ?', [
      Date.now() + 600_000,
      id,
    ]);
    await runErase(job(), id);
    expect(await request(id)).toMatchObject({ state: 'erasing' });
    const at = { ...job(), clock: { now: () => 15 * 60_000 } } as never;
    kit.queue.sent.length = 0;
    await run(db(), 'UPDATE data_requests SET erase_lease_until = ? WHERE id = ?', [
      Date.now() + 600_000,
      id,
    ]);
    await sweepErasures(at);
    expect(kit.queue.sent.some((m) => (m as { requestId?: string }).requestId === id)).toBe(false);
    await run(db(), 'UPDATE data_requests SET erase_lease_until = 1 WHERE id = ?', [id]);
    await sweepErasures(at);
    expect(kit.queue.sent.some((m) => (m as { requestId?: string }).requestId === id)).toBe(true);
  });
});
