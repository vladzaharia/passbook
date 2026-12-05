import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { runBulkChunk } from './bulk-run-chunk.ts';
import { setupVoidKit } from './connection-void-test-fixtures.ts';
import { readRun } from './repo-bulk-runs.ts';
import { setupTenantTestAuth } from './tenant-test-fixtures.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
let app: ReturnType<typeof createApp>;
let admin: () => Record<string, string>;
beforeAll(async () => {
  v = await setupVoidKit();
  const auth = await setupTenantTestAuth(v.kit, [v.kit.org.id]);
  app = createApp({ stores: auth.stores, clock: v.kit.clock });
  admin = () => auth.admin();
});
afterEach(() => run(v.kit.env.DB, 'DELETE FROM pass_bulk_locks'));

let refs = 0;
/** A voided connection pass, settled so only the run's own dispatch follows. */
async function voidedPass(c: string) {
  const id = await v.connectionPass(c, `x${++refs}`);
  await v.markMissing(id, 'void');
  await v.kit.settle();
  return id;
}
async function pushJobs(passId: string): Promise<number> {
  const rows = await all<{ id: string }>(
    v.kit.env.DB,
    "SELECT id FROM outbox WHERE pass_id = ? AND kind = 'push'",
    [passId],
  );
  const ids = new Set(rows.map((r) => r.id));
  return v.kit.queue.sent.filter((m) => ids.has(String((m as { outboxId?: string }).outboxId)))
    .length;
}
const count = async (sql: string, ...params: string[]) =>
  (await first<{ n: number }>(v.kit.env.DB, sql, params))?.n ?? 0;
const hookRows = (endpoint: string) =>
  count('SELECT COUNT(*) n FROM webhook_deliveries WHERE endpoint_id = ?', endpoint);
const auditRows = (id: string) =>
  count(`SELECT COUNT(*) n FROM audit_log WHERE target_id = ? AND action = 'pass.unvoid'`, id);

describe('bulk run: unvoid dispatch', () => {
  it('pushes and delivers the webhook once per restored pass, none for a skipped one, and not again on a retry', async () => {
    const endpoint = await seedEndpoint(v.kit.env.DB, {
      orgId: v.kit.org.id,
      eventTypes: ['pass.unvoided'],
    });
    const c = await v.connection();
    const [a, b, skipped] = [await voidedPass(c), await voidedPass(c), await voidedPass(c)] as [
      string,
      string,
      string,
    ];
    const res = await app.request(
      'https://wallet.test/api/v1/passes/bulk-runs',
      {
        method: 'POST',
        headers: { ...admin(), 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'unvoid',
          orgId: v.kit.org.id,
          selection: { filter: { connectionId: c, status: 'voided' }, expectCount: 3 },
        }),
      },
      v.kit.env,
    );
    expect(res.status).toBe(202);
    const runId = ((await res.json()) as { id: string }).id;
    await run(v.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [skipped]);
    const hooks = await hookRows(endpoint);
    const pushes = [await pushJobs(a), await pushJobs(b), await pushJobs(skipped)];

    expect(await runBulkChunk(jobCtxOf(v.kit), runId)).toEqual({ more: false });
    await v.kit.settle();
    expect(await readRun(v.kit.env.DB, runId)).toMatchObject({ done: 2, skipped: 1 });
    expect((await pushJobs(a)) - (pushes[0] ?? 0)).toBe(1);
    expect((await pushJobs(b)) - (pushes[1] ?? 0)).toBe(1);
    expect((await pushJobs(skipped)) - (pushes[2] ?? 0)).toBe(0);
    expect((await hookRows(endpoint)) - hooks).toBe(2);

    // The same step delivered again (a retry) changes nothing.
    expect(await runBulkChunk(jobCtxOf(v.kit), runId)).toEqual({ more: false });
    await v.kit.settle();
    expect((await pushJobs(a)) - (pushes[0] ?? 0)).toBe(1);
    expect((await pushJobs(b)) - (pushes[1] ?? 0)).toBe(1);
    expect((await hookRows(endpoint)) - hooks).toBe(2);
    expect([await auditRows(a), await auditRows(b), await auditRows(skipped)]).toEqual([1, 1, 0]);
  });
});
