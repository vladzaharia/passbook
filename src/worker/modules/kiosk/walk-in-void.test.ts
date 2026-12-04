import { beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/factories.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { SYSTEM } from '../passes/identity-move-revoke.ts';
import { setPassStatus } from '../passes/service-status.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';
import { MAX_VOID_ATTEMPTS, sweepUnacceptedWalkIns, WALK_IN_GRACE_MS } from './walk-in-void.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
let kiosk: Record<string, string>;
let passId = '';
let key = '';
const db = () => fx.kit.env.DB;
const sweep = () => sweepUnacceptedWalkIns(jobCtxOf(fx.kit));
const late = () => fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
const statusOf = async (id = passId) =>
  (await first<{ status: string }>(db(), 'SELECT status FROM passes WHERE id = ?', [id]))?.status;
const walkIn = async () => {
  const body = fx.body();
  key = body.idempotencyKey;
  await fx.kit.post(kiosk, '/kiosk/walk-in', body);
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

  it('gives up on a void that keeps failing and still voids the rows behind it', async () => {
    await lose();
    const poisoned = await walkIn();
    await run(
      db(),
      `CREATE TRIGGER poison BEFORE UPDATE OF status ON passes WHEN NEW.id = '${poisoned}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    const next = await walkIn();
    late();
    for (let i = 0; i < MAX_VOID_ATTEMPTS; i++) await sweep();
    expect(await statusOf(next)).toBe('voided');
    expect(await statusOf(poisoned)).toBe('active');
    const row = await first<{ closed_reason: string; attempts: number }>(
      db(),
      'SELECT closed_reason, attempts FROM kiosk_walk_in_checks WHERE pass_id = ?',
      [poisoned],
    );
    expect(row).toEqual({ closed_reason: 'failed', attempts: MAX_VOID_ATTEMPTS });
  });

  it('settles at most five passes of one org per run', async () => {
    await lose();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await walkIn());
    late();
    await sweep();
    const voided = (await Promise.all(ids.map((id) => statusOf(id)))).filter((s) => s === 'voided');
    expect(voided).toHaveLength(5);
    await sweep();
    expect(await statusOf(ids[6])).toBe('voided');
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
