import { beforeAll, describe, expect, it } from 'vitest';
import type { Mode } from '../../../shared/contracts/common.ts';
import { run } from '../../platform/db.ts';
import type { Pass } from '../passes/repo-map.ts';
import type { ScanActor } from './actor.ts';
import { scanCapabilityChecks } from './authority-checks.ts';
import { liveTenantFixture } from './live-tenant-test-fixtures.ts';
import { heldGateCapacityStmt } from './repo-act-gate-preflight.ts';
import { eventTotalsStmt, liveEventPresenceSql } from './repo-event-attendance.ts';
import { scanLedgerCommonScopeSql, scanLedgerSuccessfulCandidateSql } from './repo-feed-scope.ts';
import { capacityFullPredicate } from './repo-gates.ts';
import {
  clearScanRetentionDeleteStmt,
  retainedEventCountSql,
  stageScanRetentionDeleteStmt,
} from './repo-scan-retention.ts';
import { prepareScanRetentionDelete } from './scan-retention-proof.ts';
import { codeOf, key, type ScanKit } from './test-kit.ts';

// Differential: the statements as they read before each CTE was referenced once.
const sub = (cte: string) => ({
  org: `(SELECT org_id FROM ${cte})`,
  mode: `(SELECT mode FROM ${cte})`,
  event: `(SELECT event_id FROM ${cte})`,
});
const oldChain = (cte: string, capacity: boolean) => {
  const s = sub(cte);
  const witness = `SELECT witness.id AS witness_id FROM scans witness JOIN ${cte} scope
    ON witness.org_id=scope.org_id AND witness.mode=scope.mode AND witness.event_id=scope.event_id
    WHERE (witness.state='done' AND witness.outcome='ok' AND witness.action_kind='check_in'
      AND witness.undone_by IS NULL AND witness.pass_id IS NOT NULL
      AND witness.id IN (SELECT witness_id FROM live))`;
  return `live AS MATERIALIZED (
      ${liveEventPresenceSql(s.org, s.mode, s.event, '1', true, capacity)}
    ), common AS MATERIALIZED (
      ${witness} AND ${scanLedgerCommonScopeSql('witness')}
    ), candidate AS MATERIALIZED (
      ${witness} AND ${scanLedgerSuccessfulCandidateSql('witness')}
    ), verified AS MATERIALIZED (
      SELECT live.pass_id,live.state FROM live
      JOIN common USING(witness_id) JOIN candidate USING(witness_id)
    )`;
};
const oldTotals = `WITH scope AS MATERIALIZED (SELECT ? AS org_id, ? AS mode, ? AS event_id),
  ${oldChain('scope', false)}, totals AS MATERIALIZED (
    SELECT COUNT(DISTINCT verified.pass_id) AS arrived,
      COUNT(DISTINCT CASE WHEN verified.state='in' THEN verified.pass_id END) AS inside
    FROM verified)
  SELECT totals.arrived + ${retainedEventCountSql('scope.org_id', 'scope.mode', 'scope.event_id', false)} AS arrived,
    totals.inside + ${retainedEventCountSql('scope.org_id', 'scope.mode', 'scope.event_id', true)} AS inside
  FROM totals CROSS JOIN scope`;
const oldHeld = `WITH scope AS MATERIALIZED (
    SELECT org_id,mode,id AS event_id,capacity,reentry,? AS pass_id
    FROM scan_events WHERE id=? AND org_id=? AND mode=?
  ), ${oldChain('scope', true)}, totals AS MATERIALIZED (
    SELECT COUNT(DISTINCT verified.pass_id) AS arrived,
      COUNT(DISTINCT CASE WHEN verified.state='in' THEN verified.pass_id END) AS inside,
      COALESCE(MAX(CASE WHEN verified.pass_id=scope.pass_id THEN 1 ELSE 0 END),0) AS has_arrived,
      COALESCE(MAX(CASE WHEN verified.pass_id=scope.pass_id AND verified.state='in'
        THEN 1 ELSE 0 END),0) AS has_inside
    FROM verified CROSS JOIN scope)
  SELECT CASE WHEN scope.capacity IS NULL THEN 0 WHEN scope.reentry=1 THEN
    (totals.inside + ${retainedEventCountSql('scope.org_id', 'scope.mode', 'scope.event_id', true)}
      >=scope.capacity AND NOT totals.has_inside)
    ELSE (totals.arrived + ${retainedEventCountSql('scope.org_id', 'scope.mode', 'scope.event_id', false)}
      >=scope.capacity AND NOT totals.has_arrived) END AS full
  FROM scope CROSS JOIN totals`;
const oldCapacity = (reentry: boolean) =>
  `SELECT (WITH capacity_scope AS MATERIALIZED (
    SELECT ? AS org_id, ? AS mode, ? AS event_id, ? AS pass_id, ? AS maximum
  ), ${oldChain('capacity_scope', true)}, totals AS MATERIALIZED (
    SELECT COUNT(DISTINCT verified.pass_id) AS occupied,
      COALESCE(MAX(CASE WHEN verified.pass_id=capacity_scope.pass_id THEN 1 ELSE 0 END),0) AS has_pass
    FROM verified CROSS JOIN capacity_scope ${reentry ? "WHERE verified.state='in'" : ''}
  )
  SELECT totals.occupied
    + ${retainedEventCountSql('capacity_scope.org_id', 'capacity_scope.mode', 'capacity_scope.event_id', reentry)}
    >= capacity_scope.maximum AND NOT totals.has_pass
  FROM capacity_scope CROSS JOIN totals) AS full`;

const tenant = liveTenantFixture();
let kit: ScanKit;
let templateId: string;
beforeAll(async () => {
  ({ kit } = await tenant.setup());
  templateId = await kit.scanTemplate('CTE once', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
});

const one = async (sql: string, params: unknown[]) =>
  kit.env.DB.prepare(sql)
    .bind(...params)
    .first();

const mode = 'live' as Mode;

const TOO_DEEP = Symbol('too deep');
/** The previous statements nest deeper than newer workerd builds allow; the new ones must still run. */
const previous = async (sql: string, params: unknown[]) =>
  one(sql, params).catch((e: unknown) => {
    if (/nested too deep/.test(String(e))) return TOO_DEEP;
    throw e;
  });

/** An event with five checked-in passes and one stranger, and the old and new statements compared on it. */
async function populate() {
  const event = await kit.event({ templateIds: [templateId] });
  const scanner = await kit.scanner({ eventId: event.id });
  const passes: Pass[] = [];
  const scans: string[] = [];
  for (let n = 0; n < 5; n++) {
    const pass = await kit.scanPass(templateId);
    passes.push(pass);
    const res = await kit.post(scanner.headers, '/actions', {
      input: codeOf(pass),
      idempotencyKey: key(),
      clientTs: kit.clock.now(),
      actionId: 'check_in',
    });
    expect(res.status).toBe(200);
    scans.push(((await res.json()) as { scanId: string }).scanId);
  }
  const stranger = await kit.scanPass(templateId);
  const org = kit.org.id;
  const totals = () => eventTotalsStmt(kit.env.DB, org, mode, event.id).first();
  const compare = async (as?: ScanActor) => {
    const actor = as ?? ({ orgId: org, mode } as never);
    const seen: unknown[] = [];
    const agree = async (got: unknown, was: unknown) => {
      seen.push(got);
      if (was !== TOO_DEEP) expect(got).toEqual(was);
    };
    await agree(await totals(), await previous(oldTotals, [org, mode, event.id]));
    for (const [capacity, reentry] of [
      [null, 0],
      [1, 1],
      [3, 1],
      [3, 0],
      [5, 0],
    ] as const) {
      await run(kit.env.DB, 'UPDATE scan_events SET capacity=?, reentry=? WHERE id=?', [
        capacity,
        reentry,
        event.id,
      ]);
      for (const p of [...passes, stranger]) {
        const gate = { passId: p.id, actionId: 'check_in', scope: 'event' };
        await agree(
          await heldGateCapacityStmt(kit.env.DB, actor, gate, event.id).first(),
          await previous(oldHeld, [p.id, event.id, org, mode]),
        );
        for (const re of [true, false]) {
          const max = capacity ?? 2;
          const now = capacityFullPredicate(org, mode, event.id, max, re, p.id);
          await agree(
            await one(`SELECT ${now.sql} AS full`, now.params),
            await previous(oldCapacity(re), [org, mode, event.id, p.id, max]),
          );
        }
      }
    }
    // Pinned so the new statements are held to the same answers where the previous ones cannot run.
    expect(seen).toMatchSnapshot();
  };
  return { event, scanner, passes, scans, totals, compare };
}

const arrivedOf = async (totals: () => Promise<unknown>) =>
  ((await totals()) as { arrived: number }).arrived;

describe('capacity statements read each CTE once with identical results', () => {
  it('matches the previous statements across presence, undo, deletion and capacity', async () => {
    const { passes, scans, totals, compare } = await populate();
    await compare();
    expect(await totals()).toEqual({ arrived: 5, inside: 5 });
    // One pass leaves, one scan is undone, one pass is deleted, one is removed.
    await run(kit.env.DB, "UPDATE scan_presence SET state='out' WHERE pass_id=?", [passes[0]?.id]);
    await run(kit.env.DB, "UPDATE scan_gates SET state='out' WHERE pass_id=?", [passes[0]?.id]);
    await compare();
    await run(kit.env.DB, 'UPDATE scans SET undone_by=?, undone_at=1 WHERE id=?', ['u', scans[1]]);
    await compare();
    await run(kit.env.DB, 'UPDATE passes SET deleted_at=1 WHERE id=?', [passes[2]?.id]);
    await run(kit.env.DB, 'UPDATE passes SET removed_at=1 WHERE id=?', [passes[3]?.id]);
    await compare();
  });

  it('matches the previous statements for the legacy gate arm and untracked presence', async () => {
    const { event, passes, totals, compare } = await populate();
    const db = kit.env.DB;
    // Passes 0 and 1 keep only an event-scoped gate row (no presence row to prove the entry); pass 1 is then deleted.
    for (const pass of [passes[0], passes[1]]) {
      await run(db, 'DELETE FROM scan_presence WHERE pass_id=?', [pass?.id]);
      await run(db, "UPDATE scan_gates SET scope='event:' || ? WHERE pass_id=?", [
        event.id,
        pass?.id,
      ]);
    }
    await compare();
    expect(await arrivedOf(totals)).toBe(5);
    await run(db, 'UPDATE passes SET deleted_at=1 WHERE id=?', [passes[1]?.id]);
    await compare();
    expect(await arrivedOf(totals)).toBe(4);
    // Pass 2 is an untracked entrant that dies; pass 3 a tracked one that dies: only occupancy tells them apart.
    await run(db, 'UPDATE scan_presence SET tracking=0 WHERE pass_id IN (?, ?)', [
      passes[2]?.id,
      passes[3]?.id,
    ]);
    await run(db, 'UPDATE scan_presence SET tracking=1 WHERE pass_id=?', [passes[3]?.id]);
    await run(db, 'UPDATE passes SET deleted_at=1 WHERE id IN (?, ?)', [
      passes[2]?.id,
      passes[3]?.id,
    ]);
    await compare();
  });

  it('matches the previous statements with proven retained deletions', async () => {
    const { passes, scans, totals, compare } = await populate();
    const db = kit.env.DB;
    for (const pass of [passes[0], passes[1]]) {
      if (!pass) throw new Error('Missing pass');
      const deletion = await prepareScanRetentionDelete(kit.env, pass);
      await db.batch([
        stageScanRetentionDeleteStmt(db, pass.id, deletion),
        db.prepare('DELETE FROM passes WHERE id=?').bind(pass.id),
        clearScanRetentionDeleteStmt(db, deletion),
      ]);
    }
    const retained = await db
      .prepare('SELECT count(*) AS n FROM scan_retained_gates WHERE scan_id IN (?, ?)')
      .bind(scans[0], scans[1])
      .first<{ n: number }>();
    expect(retained?.n).toBe(2);
    await compare();
    expect(await totals()).toEqual({ arrived: 5, inside: 5 });
  });

  it('excludes a witness outside the ledger scope exactly as before', async () => {
    const { scanner, passes, scans, totals, compare } = await populate();
    const db = kit.env.DB;
    // Live presence still names each witness; only the ledger scope drops them.
    await run(db, 'INSERT INTO scan_quarantine_exclusions (scan_id) VALUES (?)', [scans[0]]);
    await compare();
    expect(await arrivedOf(totals)).toBe(4);
    await run(db, 'UPDATE passes SET test_data_quarantined=1 WHERE id=?', [passes[1]?.id]);
    await compare();
    expect(await arrivedOf(totals)).toBe(3);
    await run(db, "UPDATE scanners SET mode='test' WHERE id=?", [scanner.id]);
    await compare();
  });
});

describe('a staffed scanning session reads each CTE once with identical results', () => {
  it('matches the previous statements for an actor with a scanning session row', async () => {
    const { compare, totals } = await populate();
    const screen = await tenant.managedScreen({ role: 'pass_operator' });
    expect(screen.actor.scanningSession).toBeTruthy();
    expect(scanCapabilityChecks(screen.actor).length).toBeGreaterThan(0);
    await compare(screen.actor);
    expect(await totals()).toEqual({ arrived: 5, inside: 5 });
  });
});
