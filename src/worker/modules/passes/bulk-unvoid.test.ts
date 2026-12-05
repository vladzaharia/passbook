import { beforeAll, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { seedEndpoint } from '../webhooks/webhooks-test-fixtures.ts';
import { grantKitMembership } from './apple-release-test-fixtures.ts';
import { bulkPassAction, selectBulkPasses } from './bulk-actions.ts';
import { setupVoidKit } from './connection-void-test-fixtures.ts';
import { tenantAuthorityOf } from './http.ts';
import { getPass } from './repo-read-pass.ts';
import { voidPass } from './service.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
beforeAll(async () => {
  v = await setupVoidKit();
});

const person = { type: 'user', id: 'u1' } as const;
const scope = () => ({ orgId: v.kit.org.id, mode: 'live' as const, principal: 'session' as const });
const unvoid = (ids: string[], voidedBy?: { connectionId: string; since?: number }) =>
  bulkPassAction(jobCtxOf(v.kit), person, { action: 'unvoid', ids, voidedBy }, scope());
const count = async (sql: string, ...params: SqlValue[]) =>
  (await first<{ n: number }>(v.kit.env.DB, sql, params))?.n ?? 0;

describe('bulk unvoid', () => {
  it('restores voided passes by id, one audit entry and event each', async () => {
    const c = await v.connection();
    const ids = [await v.connectionPass(c, 'a'), await v.connectionPass(c, 'b')];
    for (const id of ids) await v.markMissing(id, 'void');
    const result = await unvoid(ids);
    expect(result).toEqual({ done: 2, skipped: [] });
    for (const id of ids) {
      expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
      expect(
        await count(
          `SELECT COUNT(*) n FROM audit_log WHERE target_id = ? AND action = 'pass.unvoid'`,
          id,
        ),
      ).toBe(1);
      expect(
        await count(
          `SELECT COUNT(*) n FROM pass_events WHERE pass_id = ? AND kind = 'pass.unvoided'`,
          id,
        ),
      ).toBe(1);
    }
  });

  it('counts an active pass as done without a write; skips a removed pass', async () => {
    const c = await v.connection();
    const active = await v.connectionPass(c, 'act');
    const removed = await v.connectionPass(c, 'rem');
    await v.markMissing(removed, 'void');
    await run(v.kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [removed]);
    const before = (await getPass(v.kit.env.DB, active))?.version;
    const result = await unvoid([active, removed]);
    expect(result).toEqual({ done: 1, skipped: [{ id: removed, code: 'PASS_REMOVED' }] });
    expect((await getPass(v.kit.env.DB, active))?.version).toBe(before);
  });

  it('skips a pass of another mode', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'm');
    await v.markMissing(id, 'void');
    const result = await bulkPassAction(
      jobCtxOf(v.kit),
      person,
      { action: 'unvoid', ids: [id] },
      { orgId: v.kit.org.id, mode: 'test', principal: 'session' },
    );
    expect(result.skipped).toEqual([{ id, code: 'MODE_MISMATCH' }]);
  });

  it('skips a pass that changed after the selection', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 's');
    await v.markMissing(id, 'void');
    const selection = await selectBulkPasses(
      jobCtxOf(v.kit),
      { action: 'unvoid', ids: [id] },
      scope(),
    );
    await run(v.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [id]);
    const result = await bulkPassAction(
      jobCtxOf(v.kit),
      person,
      { action: 'unvoid', ids: [id] },
      scope(),
      undefined,
      selection,
    );
    expect(result.skipped).toEqual([{ id, code: 'PASS_CHANGED' }]);
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });

  it('with voidedBy, skips a pass a person voided after the selection', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'pv');
    await v.markMissing(id, 'flag');
    await voidPass(jobCtxOf(v.kit), person, id, v.kit.org.id);
    const result = await unvoid([id], { connectionId: c });
    expect(result.skipped.map((s) => s.code)).toEqual(['VOID_REASON_CHANGED']);
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });

  it('with voidedBy, restores a pass the connection voided', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'cv');
    await v.markMissing(id, 'void');
    expect(await unvoid([id], { connectionId: c })).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
  });

  it('keeps the live count and leaves the printed ticket void', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'pr');
    await run(
      v.kit.env.DB,
      `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation,
         status, created_by, created_at) VALUES (?, ?, ?, 'live', ?, ?, 1, 'active', 'u1', 1)`,
      [`print-${id}`, id, v.kit.org.id, 'a'.repeat(64), 'b'.repeat(32)],
    );
    const live = () =>
      count(`SELECT COUNT(*) n FROM passes WHERE org_id = ? AND removed_at IS NULL`, v.kit.org.id);
    const before = await live();
    await v.markMissing(id, 'void');
    expect(
      await count(`SELECT COUNT(*) n FROM pass_prints WHERE pass_id = ? AND status = 'voided'`, id),
    ).toBe(1);
    await unvoid([id]);
    expect(await live()).toBe(before);
    expect(
      await count(
        `SELECT COUNT(*) n FROM pass_prints WHERE pass_id = ? AND status = 'voided' AND void_cause = 'pass_voided'`,
        id,
      ),
    ).toBe(1);
    expect(
      await count(`SELECT COUNT(*) n FROM pass_prints WHERE pass_id = ? AND status = 'active'`, id),
    ).toBe(0);
  });

  it('a later sync that still finds the record gone voids the restored pass again', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'resync');
    await v.markMissing(id, 'flag');
    await v.markMissing(id, 'void');
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
    expect(await unvoid([id], { connectionId: c })).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
    await v.markMissing(id, 'flag');
    await v.markMissing(id, 'void');
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });
});

/** A voided connection pass, settled so only the unvoid's own dispatch follows. */
async function voidedPass(c: string, ref: string, how: 'void' | 'flag' = 'void') {
  const id = await v.connectionPass(c, ref);
  await v.markMissing(id, how);
  await v.kit.settle();
  return id;
}
/** Push jobs sent to the queue so far for the pass's outbox rows. */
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
const hookRows = (endpoint: string) =>
  count('SELECT COUNT(*) n FROM webhook_deliveries WHERE endpoint_id = ?', endpoint);

describe('bulk unvoid dispatch', () => {
  it('pushes once and records one webhook delivery per restored pass, and none for a skipped one', async () => {
    const endpoint = await seedEndpoint(v.kit.env.DB, {
      orgId: v.kit.org.id,
      eventTypes: ['pass.unvoided'],
    });
    for (const withVoidedBy of [false, true]) {
      const c = await v.connection();
      const a = await voidedPass(c, `d-a-${withVoidedBy}`);
      const b = await voidedPass(c, `d-b-${withVoidedBy}`);
      const skipped = await voidedPass(c, `d-s-${withVoidedBy}`);
      const rows = await hookRows(endpoint);
      const pushes = [await pushJobs(a), await pushJobs(b), await pushJobs(skipped)];
      const selection = await selectBulkPasses(
        jobCtxOf(v.kit),
        { action: 'unvoid', ids: [a, b, skipped] },
        scope(),
      );
      await run(v.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [skipped]);
      const result = await bulkPassAction(
        jobCtxOf(v.kit),
        person,
        {
          action: 'unvoid',
          ids: [a, b, skipped],
          ...(withVoidedBy ? { voidedBy: { connectionId: c } } : {}),
        },
        scope(),
        undefined,
        selection,
      );
      await v.kit.settle();
      expect(result.done).toBe(2);
      expect(result.skipped.map((s) => s.id)).toEqual([skipped]);
      expect((await pushJobs(a)) - (pushes[0] ?? 0)).toBe(1);
      expect((await pushJobs(b)) - (pushes[1] ?? 0)).toBe(1);
      expect((await pushJobs(skipped)) - (pushes[2] ?? 0)).toBe(0);
      expect((await hookRows(endpoint)) - rows).toBe(2);
    }
  });

  it('still pushes when the audit write after the commit fails', async () => {
    const c = await v.connection();
    const p = await voidedPass(c, 'l1');
    const before = await pushJobs(p);
    await run(
      v.kit.env.DB,
      `CREATE TRIGGER fail_unvoid_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'pass.unvoid'
       BEGIN SELECT RAISE(ABORT, 'audit down'); END`,
    );
    try {
      await unvoid([p], { connectionId: c }).catch(() => null);
    } finally {
      await run(v.kit.env.DB, 'DROP TRIGGER fail_unvoid_audit');
    }
    await v.kit.settle();
    expect((await getPass(v.kit.env.DB, p))?.status).toBe('active');
    expect((await pushJobs(p)) - before).toBe(1);
  });
});

describe('bulk unvoid with a tenant authority', () => {
  async function authority() {
    const user = await makeUser(v.kit.fx);
    await grantKitMembership(v.kit, v.kit.org.id, user.id, ['org_admin']);
    const fixture = await makeSession(v.kit.fx, { userId: user.id, roles: ['admin', 'user'] });
    const auth = await createSessionStore(v.kit.env, v.kit.clock).resolve(fixture.cookieValue);
    if (!auth) throw new Error('Session did not resolve');
    return tenantAuthorityOf(jobCtxOf(v.kit), auth, v.kit.org.id, 'passes:operate');
  }
  const withAuthority = (
    auth: Awaited<ReturnType<typeof authority>>,
    input: Parameters<typeof bulkPassAction>[2],
    selection?: Awaited<ReturnType<typeof selectBulkPasses>>,
  ) => bulkPassAction(jobCtxOf(v.kit), person, input, scope(), auth, selection);

  it('ends the call with the authority error, as void does', async () => {
    const c = await v.connection();
    const gone = await v.connectionPass(c, 'au-1');
    const active = await v.connectionPass(c, 'au-2');
    await v.markMissing(gone, 'void');
    const auth = await authority();
    await run(v.kit.env.DB, 'UPDATE orgs SET access_revision = access_revision + 1 WHERE id = ?', [
      v.kit.org.id,
    ]);
    const voidError = await withAuthority(auth, { action: 'void', ids: [active] }).catch(
      (e: unknown) => e,
    );
    const unvoidError = await withAuthority(auth, { action: 'unvoid', ids: [gone] }).catch(
      (e: unknown) => e,
    );
    expect(voidError).toMatchObject({ status: 403, code: 'ORG_ACCESS_CHANGED' });
    expect(unvoidError).toMatchObject({ status: 403, code: 'ORG_ACCESS_CHANGED' });
    expect((await getPass(v.kit.env.DB, gone))?.status).toBe('voided');
  });

  it('names a changed pass PASS_CHANGED and a changed void reason VOID_REASON_CHANGED', async () => {
    const c = await v.connection();
    const edited = await v.connectionPass(c, 'au-3');
    const reason = await v.connectionPass(c, 'au-4');
    await v.markMissing(edited, 'void');
    await v.markMissing(reason, 'void');
    const auth = await authority();
    const ids = [edited, reason];
    const selection = await selectBulkPasses(jobCtxOf(v.kit), { action: 'unvoid', ids }, scope());
    await run(v.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [edited]);
    await run(
      v.kit.env.DB,
      `UPDATE pass_versions SET cause = 'admin' WHERE pass_id = ?
         AND version = (SELECT MAX(version) FROM pass_versions WHERE pass_id = ?)`,
      [reason, reason],
    );
    const result = await withAuthority(
      auth,
      { action: 'unvoid', ids, voidedBy: { connectionId: c } },
      selection,
    );
    expect(result.done).toBe(0);
    expect(result.skipped).toEqual([
      { id: edited, code: 'PASS_CHANGED' },
      { id: reason, code: 'VOID_REASON_CHANGED' },
    ]);
  });
});

describe('bulk unvoid of a pass whose template is archived', () => {
  it('restores it like a single unvoid does', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'arch');
    await v.markMissing(id, 'void');
    await run(v.kit.env.DB, "UPDATE templates SET status = 'archived' WHERE id = ?", [
      v.kit.template.id,
    ]);
    try {
      const result = await unvoid([id]);
      expect(result).toEqual({ done: 1, skipped: [] });
    } finally {
      await run(v.kit.env.DB, "UPDATE templates SET status = 'active' WHERE id = ?", [
        v.kit.template.id,
      ]);
    }
  });
});
