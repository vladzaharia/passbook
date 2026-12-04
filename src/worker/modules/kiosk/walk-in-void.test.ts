import { beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/factories.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { SYSTEM } from '../passes/identity-move-revoke.ts';
import { setPassStatus } from '../passes/service-status.ts';
import { claimVoid, insertCheck } from './repo-walk-in-checks.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';
import { MAX_VOID_ATTEMPTS, sweepUnacceptedWalkIns, WALK_IN_GRACE_MS } from './walk-in-void.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
let kiosk: Record<string, string>;
let passId = '';
let key = '';
let sent: ReturnType<typeof fx.body>;
const db = () => fx.kit.env.DB;
const sweep = () => sweepUnacceptedWalkIns(jobCtxOf(fx.kit));
const late = () => fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
const statusOf = async (id = passId) =>
  (await first<{ status: string }>(db(), 'SELECT status FROM passes WHERE id = ?', [id]))?.status;
const walkIn = async () => {
  sent = fx.body();
  key = sent.idempotencyKey;
  await fx.kit.post(kiosk, '/kiosk/walk-in', sent);
  passId =
    (await first<{ id: string }>(db(), 'SELECT id FROM passes ORDER BY rowid DESC LIMIT 1'))?.id ??
    '';
  return passId;
};
const audits = async (id = passId) =>
  all<{ actor_type: string }>(
    db(),
    "SELECT actor_type FROM audit_log WHERE action = 'kiosk.walk_in_void' AND target_id = ?",
    [id],
  );
const ofPass = async (table: string) =>
  (
    await first<{ n: number }>(db(), `SELECT COUNT(*) AS n FROM ${table} WHERE pass_id = ?`, [
      passId,
    ])
  )?.n;
const checkOf = () =>
  first<{ closed_reason: string | null; attempts: number; required: number }>(
    db(),
    'SELECT closed_reason, attempts, required FROM kiosk_walk_in_checks WHERE idempotency_key = ? AND scanner_id = ?',
    [key, fx.scannerId()],
  );
const lose = () =>
  run(
    db(),
    "CREATE TRIGGER fail_acc BEFORE INSERT ON scan_agreement_acceptances BEGIN SELECT RAISE(ABORT, 'boom'); END",
  );
let seeded = 0;
/** A check with no pass behind it, written straight to the table. */
const seed = (id = `seed-${++seeded}`) =>
  insertCheck(db(), {
    id,
    orgId: fx.kit.org.id,
    mode: 'live',
    scannerId: fx.scannerId(),
    idempotencyKey: id,
    required: 1,
    createdAt: fx.kit.clock.now(),
  });
const reasonOf = async (id: string) =>
  (
    await first<{ closed_reason: string | null }>(
      db(),
      'SELECT closed_reason FROM kiosk_walk_in_checks WHERE id = ?',
      [id],
    )
  )?.closed_reason;
const keep = () => run(db(), 'DROP TRIGGER fail_acc');

beforeEach(async () => {
  fx = await setupWalkIn();
  kiosk = await fx.pair();
});

describe('sweepUnacceptedWalkIns', () => {
  it('voids a walk-in whose acceptances did not land once the grace has passed, with one audit row', async () => {
    await lose();
    await walkIn();
    expect(await statusOf()).toBe('active');
    late();
    await sweep();
    expect(await statusOf()).toBe('voided');
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_type).toBe('system');
    expect((await checkOf())?.closed_reason).toBe('voided');
  });

  it('voids when fewer acceptances landed than the check required', async () => {
    await walkIn();
    await run(
      db(),
      'UPDATE kiosk_walk_in_checks SET required = 3, closed_at = NULL, closed_reason = NULL WHERE idempotency_key = ? AND scanner_id = ?',
      [key, fx.scannerId()],
    );
    // The walk-in's own check-in is not the desk's.
    await run(db(), 'DELETE FROM scans WHERE pass_id = ?', [passId]);
    late();
    await sweep();
    expect(await statusOf()).toBe('voided');
  });

  it('leaves it inside the grace', async () => {
    await lose();
    await walkIn();
    fx.kit.clock.advance(WALK_IN_GRACE_MS - 1000);
    await sweep();
    expect(await statusOf()).toBe('active');
  });

  it('leaves a walk-in whose acceptances landed and closes its check complete', async () => {
    await walkIn();
    expect((await checkOf())?.closed_reason).toBe('complete');
    late();
    await sweep();
    expect(await statusOf()).toBe('active');
  });

  it('keeps no check for a kiosk that needs no agreement, whatever it is later given', async () => {
    kiosk = await fx.pair([]);
    const before = await fx.count('kiosk_walk_in_checks');
    await fx.kit.post(kiosk, '/kiosk/walk-in', fx.body({ acceptances: [] }));
    passId =
      (await first<{ id: string }>(db(), 'SELECT id FROM passes ORDER BY rowid DESC LIMIT 1'))
        ?.id ?? '';
    expect(await fx.count('kiosk_walk_in_checks')).toBe(before);
    await run(
      db(),
      "UPDATE scanners SET settings = json_set(settings, '$.kiosk.walkIn.agreementIds', json_array(?)) WHERE id = ?",
      [fx.agreement.agreement, fx.scannerId()],
    );
    late();
    await sweep();
    expect(await statusOf()).toBe('active');
  });

  it('still voids after the kiosk drops its agreements', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      "UPDATE scanners SET settings = json_set(settings, '$.kiosk.walkIn.agreementIds', json_array()) WHERE id = ?",
      [fx.scannerId()],
    );
    late();
    await sweep();
    expect(await statusOf()).toBe('voided');
  });

  it('never voids a restored pass again', async () => {
    await lose();
    await walkIn();
    late();
    await sweep();
    await setPassStatus(jobCtxOf(fx.kit), SYSTEM, passId, 'active', fx.kit.org.id);
    await sweep();
    expect(await statusOf()).toBe('active');
    expect(await audits()).toHaveLength(1);
  });

  it('leaves a guest the desk already admitted', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      `INSERT INTO scans (id, org_id, mode, pass_id, actor_type, actor_id, actor_key, idempotency_key, request_hash, method, state, outcome, at)
       VALUES ('s1', ?, 'live', ?, 'user', 'u', 'u:1', 'k', 'h', 'manual', 'done', 'ok', 1)`,
      [fx.kit.org.id, passId],
    );
    late();
    await sweep();
    expect(await statusOf()).toBe('active');
    expect((await checkOf())?.closed_reason).toBe('desk_admitted');
  });

  it('closes the check of a pass that is already voided', async () => {
    await lose();
    await walkIn();
    await setPassStatus(jobCtxOf(fx.kit), SYSTEM, passId, 'voided', fx.kit.org.id);
    late();
    await sweep();
    expect(await audits()).toHaveLength(0);
    expect((await checkOf())?.closed_reason).toBe('inactive');
  });

  it('gives up on a void that keeps failing and still settles the rows behind it', async () => {
    await lose();
    const poisoned = await walkIn();
    await run(
      db(),
      `CREATE TRIGGER poison BEFORE UPDATE OF status ON passes WHEN NEW.id = '${poisoned}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    fx.kit.clock.advance(1000);
    await seed('behind');
    late();
    for (let i = 0; i < MAX_VOID_ATTEMPTS; i++) await sweep();
    expect(await reasonOf('behind')).toBe('no_pass');
    expect(await statusOf(poisoned)).toBe('active');
    const row = await first<{ closed_reason: string; attempts: number }>(
      db(),
      'SELECT closed_reason, attempts FROM kiosk_walk_in_checks WHERE pass_id = ?',
      [poisoned],
    );
    expect(row).toEqual({ closed_reason: 'failed', attempts: MAX_VOID_ATTEMPTS });
  });

  it('counts an attempt for a throw before the void, closes after three, and settles the rest', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      `CREATE TRIGGER no_claim BEFORE UPDATE ON kiosk_walk_in_checks WHEN NEW.closed_reason = 'voiding' AND NEW.idempotency_key = '${key}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    fx.kit.clock.advance(1000);
    await seed('after-throw');
    late();
    for (let i = 0; i < MAX_VOID_ATTEMPTS; i++) await sweep();
    await run(db(), 'DROP TRIGGER no_claim');
    expect(await checkOf()).toMatchObject({ closed_reason: 'failed', attempts: MAX_VOID_ATTEMPTS });
    expect(await reasonOf('after-throw')).toBe('no_pass');
    expect(await statusOf()).toBe('active');
  });

  it('settles at most five checks of one org per run', async () => {
    for (let i = 1; i <= 7; i++) await seed(`cap-${i}`);
    late();
    await sweep();
    const closed = (
      await Promise.all([1, 2, 3, 4, 5, 6, 7].map((i) => reasonOf(`cap-${i}`)))
    ).filter((r) => r === 'no_pass');
    expect(closed).toHaveLength(5);
    await sweep();
    expect(await reasonOf('cap-7')).toBe('no_pass');
  });

  it('refuses a replay that arrives after the sweep claimed the check, then voids', async () => {
    await lose();
    await walkIn();
    late();
    const id = (
      await first<{ id: string }>(
        db(),
        'SELECT id FROM kiosk_walk_in_checks WHERE idempotency_key = ? AND scanner_id = ?',
        [key, fx.scannerId()],
      )
    )?.id as string;
    // Step 1: the sweep claims. Step 2: the crashed request's replay runs. Step 3: the sweep resumes.
    expect(
      await claimVoid(db(), {
        id,
        orgId: fx.kit.org.id,
        passId,
        required: 1,
        at: fx.kit.clock.now(),
      }),
    ).toBe(true);
    await keep();
    await run(db(), 'DELETE FROM idempotent_requests');
    await fx.kit.post(kiosk, '/kiosk/walk-in', sent);
    expect(await ofPass('scan_agreement_acceptances')).toBe(0);
    expect(await reasonOf(id)).toBe('voiding');
    expect(await ofPass('scans')).toBe(0);
    await sweep();
    expect(await statusOf()).toBe('voided');
    expect((await checkOf())?.closed_reason).toBe('voided');
  });

  it('does not claim a check whose replay stored the acceptances first', async () => {
    await lose();
    await walkIn();
    late();
    await keep();
    await run(db(), 'DELETE FROM idempotent_requests');
    await fx.kit.post(kiosk, '/kiosk/walk-in', sent);
    expect((await checkOf())?.closed_reason).toBe('complete');
    await sweep();
    expect(await statusOf()).toBe('active');
  });

  it('keeps a claim whose void failed and finishes it on a later run', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      `CREATE TRIGGER poison BEFORE UPDATE OF status ON passes WHEN NEW.id = '${passId}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    late();
    await sweep();
    expect((await checkOf())?.closed_reason).toBe('voiding');
    await run(db(), 'DROP TRIGGER poison');
    await sweep();
    expect(await statusOf()).toBe('voided');
    expect((await checkOf())?.closed_reason).toBe('voided');
  });

  it('does not void a claimed check whose guest the desk admitted before the retry', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      `CREATE TRIGGER poison BEFORE UPDATE OF status ON passes WHEN NEW.id = '${passId}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    late();
    await sweep();
    expect((await checkOf())?.closed_reason).toBe('voiding');
    await run(db(), 'DROP TRIGGER poison');
    await run(
      db(),
      `INSERT INTO scans (id, org_id, mode, pass_id, actor_type, actor_id, actor_key, idempotency_key, request_hash, method, state, outcome, at)
       VALUES ('s-retry', ?, 'live', ?, 'user', 'u', 'u:1', 'k-retry', 'h', 'manual', 'done', 'ok', 1)`,
      [fx.kit.org.id, passId],
    );
    await sweep();
    expect(await statusOf()).toBe('active');
    expect((await checkOf())?.closed_reason).toBe('desk_admitted');
  });

  it('closes a claimed check whose pass this sweep already voided as voided, with its audit row once', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      `CREATE TRIGGER poison BEFORE UPDATE OF status ON passes WHEN NEW.id = '${passId}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    late();
    await sweep();
    await run(db(), 'DROP TRIGGER poison');
    await setPassStatus(jobCtxOf(fx.kit), SYSTEM, passId, 'voided', fx.kit.org.id);
    await sweep();
    expect((await checkOf())?.closed_reason).toBe('voided');
    expect(await audits()).toHaveLength(1);
  });

  it('reopens a check closed with no pass when the same key then creates the pass', async () => {
    await seed('retry-key-1');
    late();
    await sweep();
    expect(await reasonOf('retry-key-1')).toBe('no_pass');
    await lose();
    key = 'retry-key-1';
    await fx.kit.post(kiosk, '/kiosk/walk-in', fx.body({ idempotencyKey: 'retry-key-1' }));
    passId =
      (await first<{ id: string }>(db(), 'SELECT id FROM passes ORDER BY rowid DESC LIMIT 1'))
        ?.id ?? '';
    expect(await reasonOf('retry-key-1')).toBeNull();
    late();
    await sweep();
    expect(await statusOf()).toBe('voided');
  });

  it('voids a check the sweep reaches a day late', async () => {
    await lose();
    await walkIn();
    fx.kit.clock.advance(25 * 3_600_000);
    await sweep();
    expect(await statusOf()).toBe('voided');
  });

  it('voids a pass whose only admission was undone', async () => {
    await lose();
    await walkIn();
    await run(
      db(),
      `INSERT INTO scans (id, org_id, mode, pass_id, actor_type, actor_id, actor_key, idempotency_key, request_hash, method, state, outcome, at, undone_by)
       VALUES ('s2', ?, 'live', ?, 'user', 'u', 'u:1', 'k2', 'h', 'manual', 'done', 'ok', 1, 'u2')`,
      [fx.kit.org.id, passId],
    );
    late();
    await sweep();
    expect(await statusOf()).toBe('voided');
  });

  it('leaves a walk-in of a kiosk that is in another org', async () => {
    await lose();
    await walkIn();
    const other = await makeOrg(fx.kit.fx);
    await run(db(), 'PRAGMA defer_foreign_keys = ON');
    await run(db(), 'UPDATE scanners SET org_id = ? WHERE id = ?', [other.id, fx.scannerId()]);
    await run(
      db(),
      'UPDATE kiosk_walk_in_checks SET org_id = ? WHERE idempotency_key = ? AND scanner_id = ?',
      [other.id, key, fx.scannerId()],
    );
    late();
    await sweep();
    expect(await statusOf()).toBe('active');
  });

  it('does nothing the second time', async () => {
    await lose();
    await walkIn();
    late();
    await sweep();
    const before = await first<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM audit_log');
    await keep();
    await sweep();
    expect(await statusOf()).toBe('voided');
    expect(await audits()).toHaveLength(1);
    expect((await first<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM audit_log'))?.n).toBe(
      before?.n,
    );
  });
});
