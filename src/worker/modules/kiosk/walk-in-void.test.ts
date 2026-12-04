import { beforeEach, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/factories.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupWalkIn } from './walk-in-test-fixtures.ts';
import { sweepUnacceptedWalkIns, WALK_IN_GRACE_MS } from './walk-in-void.ts';

let fx: Awaited<ReturnType<typeof setupWalkIn>>;
let kiosk: Record<string, string>;
let passId = '';
const db = () => fx.kit.env.DB;
const sweep = () => sweepUnacceptedWalkIns(jobCtxOf(fx.kit));
const statuses = async () =>
  (await all<{ status: string }>(db(), 'SELECT status FROM passes WHERE id = ?', [passId])).map(
    (r) => r.status,
  );
const walkIn = async () => {
  await fx.kit.post(kiosk, '/kiosk/walk-in', fx.body());
  passId =
    (await first<{ id: string }>(db(), 'SELECT id FROM passes ORDER BY rowid DESC LIMIT 1'))?.id ??
    '';
};
const audits = async () =>
  all<{ actor_type: string; target_id: string }>(
    db(),
    "SELECT actor_type, target_id FROM audit_log WHERE action = 'kiosk.walk_in_void' AND target_id = ?",
    [passId],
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
    expect(await statuses()).toEqual(['active']);
    fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
    await sweep();
    expect(await statuses()).toEqual(['voided']);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_type).toBe('system');
  });

  it('leaves it inside the grace', async () => {
    await lose();
    await walkIn();
    fx.kit.clock.advance(WALK_IN_GRACE_MS - 1000);
    await sweep();
    expect(await statuses()).toEqual(['active']);
    expect(await audits()).toHaveLength(0);
  });

  it('leaves a walk-in whose acceptances landed', async () => {
    await walkIn();
    expect(await fx.count('scan_agreement_acceptances')).toBe(1);
    fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
    await sweep();
    expect(await statuses()).toEqual(['active']);
  });

  it('leaves a pass that was not issued by a walk-in', async () => {
    await lose();
    await walkIn();
    await run(db(), "UPDATE pass_events SET actor_type = 'user' WHERE kind = 'pass.issued'");
    fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
    await sweep();
    expect(await statuses()).toEqual(['active']);
    await run(
      db(),
      "UPDATE pass_events SET actor_type = 'scanner', data = '{\"source\":null}' WHERE kind = 'pass.issued'",
    );
    await sweep();
    expect(await statuses()).toEqual(['active']);
  });

  it('leaves a walk-in of a kiosk that is in another org', async () => {
    await lose();
    await walkIn();
    const other = await makeOrg(fx.kit.fx);
    await run(db(), 'PRAGMA defer_foreign_keys = ON');
    await run(db(), 'UPDATE scanners SET org_id = ? WHERE id = ?', [other.id, fx.scannerId()]);
    fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
    await sweep();
    expect(await statuses()).toEqual(['active']);
  });

  it('does nothing the second time', async () => {
    await lose();
    await walkIn();
    fx.kit.clock.advance(WALK_IN_GRACE_MS + 1000);
    await sweep();
    const before = await first<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM audit_log');
    await keep();
    await sweep();
    expect(await statuses()).toEqual(['voided']);
    expect(await audits()).toHaveLength(1);
    expect((await first<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM audit_log'))?.n).toBe(
      before?.n,
    );
  });
});
