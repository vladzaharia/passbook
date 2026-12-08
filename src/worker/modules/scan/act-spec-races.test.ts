import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CheckInPolicy } from '../../../shared/contracts/check-in.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { all, first, run } from '../../platform/db.ts';
import { putPassCheckIn } from '../passes/check-in.ts';
import { specStats } from './act-spec-reads.ts';
import { stageVersion } from './action-template-read-race-test-fixtures.ts';
import { afterBatch, beforeBatch } from './batch-interceptor-test-support.ts';
import { RACE_SCAN_CLAIM } from './race-tags.ts';
import {
  codeOf,
  key,
  type ScanKit,
  setupScanKit,
  startScanCredentialTransfer,
} from './test-kit.ts';

/*
 * The preflight of a check-in is read in the claim's own batch. Whatever moves after that batch is
 * caught where it always was, at the commit; whatever the batch could not answer falls back to the
 * preflight batch of old (a miss). Every answer is the one the read-first path gives.
 */
let kit: ScanKit;
let template: string;
let baseline: number;
beforeAll(async () => {
  kit = await setupScanKit();
  baseline = kit.clock.now();
  template = await kit.scanTemplate('Spec races', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});
beforeEach(() => kit.clock.set(baseline));

type Pass = Awaited<ReturnType<ScanKit['scanPass']>>;
const rulesPass = async (rules: CheckInPolicy): Promise<Pass> => {
  const p = await kit.scanPass(template);
  await putPassCheckIn(kit.ctx, { type: 'system', id: null }, p.id, rules, null);
  return p;
};
const send = (headers: Record<string, string>, p: Pass) =>
  kit.post(headers, '/actions', {
    input: codeOf(p),
    clientTs: kit.clock.now(),
    idempotencyKey: key(),
    actionId: 'check_in',
  });
const problem = async (res: Response) => ({
  status: res.status,
  code: res.status === 200 ? null : ((await res.clone().json()) as { code?: string }).code,
});

/** The scan of `p` at `headers` with `mutate` landing right after the claim batch; the speculation counts. */
async function raced(
  headers: Record<string, string>,
  p: Pass,
  mutate: (db: D1Database) => Promise<unknown>,
) {
  const before = { ...specStats };
  const { result, fired } = await afterBatch(
    kit.env,
    RACE_SCAN_CLAIM,
    async (db) => void (await mutate(db)),
    () => send(headers, p),
  );
  expect(fired).toBe(true);
  return {
    res: result,
    hit: specStats.hit - before.hit,
    miss: specStats.miss - before.miss,
  };
}

const okScans = (p: Pass) =>
  all<{ id: string }>(kit.env.DB, "SELECT id FROM scans WHERE pass_id=? AND outcome='ok'", [p.id]);
const gates = (p: Pass) =>
  all<{ scope: string }>(kit.env.DB, 'SELECT scope FROM scan_gates WHERE pass_id=?', [p.id]);

describe('a change after the claim batch is caught at the commit', () => {
  it('a credential transfer after the batch: 409 SCAN_PASS_CHANGED, nothing admitted', async () => {
    const s = await kit.scanner({ templateIds: [template] });
    const p = await kit.scanPass(template);
    const seen = await raced(s.headers, p, (db) => startScanCredentialTransfer(kit, p.id, { db }));
    expect(await problem(seen.res)).toEqual({ status: 409, code: 'SCAN_PASS_CHANGED' });
    expect([seen.hit, seen.miss]).toEqual([1, 0]);
    expect(await okScans(p)).toEqual([]);
    expect(await gates(p)).toEqual([]);
  });

  it('a template repinned after the batch: the commit asks no template state, the scan is as evaluated', async () => {
    const s = await kit.scanner({ templateIds: [template] });
    const p = await kit.scanPass(template);
    await stageVersion(kit, template, 'v2', () => {}, 'same-build');
    const seen = await raced(s.headers, p, (db) =>
      run(db, 'UPDATE passes SET template_version=?, release_id=NULL WHERE id=?', ['v2', p.id]),
    );
    expect(await seen.res.json()).toMatchObject({
      kind: 'ok',
      display: { templateVersion: 'v1' },
    });
    expect([seen.hit, seen.miss]).toEqual([1, 0]);
  });

  it('check-in rules edited after the batch: 409 SCAN_PASS_CHANGED, nothing admitted', async () => {
    const s = await kit.scanner({ templateIds: [template] });
    const p = await rulesPass({ mode: 'single' });
    const seen = await raced(s.headers, p, (db) =>
      run(db, 'UPDATE pass_check_in SET rules=? WHERE pass_id=?', ['{"mode":"in_out"}', p.id]),
    );
    expect(await problem(seen.res)).toEqual({ status: 409, code: 'SCAN_PASS_CHANGED' });
    expect([seen.hit, seen.miss]).toEqual([1, 0]);
    expect(await okScans(p)).toEqual([]);
    expect(await gates(p)).toEqual([]);
  });

  it('an org suspended after the batch admits nothing', async () => {
    const s = await kit.scanner({ templateIds: [template] });
    const p = await kit.scanPass(template);
    try {
      const seen = await raced(s.headers, p, (db) =>
        run(db, "UPDATE orgs SET status='suspended' WHERE id=?", [kit.org.id]),
      );
      expect(await problem(seen.res)).toEqual({ status: 403, code: 'ORG_ACCESS_CHANGED' });
      expect([seen.hit, seen.miss]).toEqual([1, 0]);
    } finally {
      await run(kit.env.DB, "UPDATE orgs SET status='active' WHERE id=?", [kit.org.id]);
    }
    expect(await okScans(p)).toEqual([]);
    expect(await gates(p)).toEqual([]);
  });

  it('a connection disabled after the batch: 409 SCAN_PASS_CHANGED, nothing admitted', async () => {
    const s = await kit.scanner({ templateIds: [template] });
    const p = await kit.scanPass(template);
    const connectionId = kit.ctx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at)
       VALUES (?, ?, 'demo', 'Spec race', 1, 1)`,
      [connectionId, kit.org.id],
    );
    await run(
      kit.env.DB,
      "UPDATE passes SET connection_id=?, external_ref='spec-race' WHERE id=?",
      [connectionId, p.id],
    );
    const seen = await raced(s.headers, p, (db) =>
      run(db, 'UPDATE connections SET enabled=0 WHERE id=?', [connectionId]),
    );
    expect(await problem(seen.res)).toEqual({ status: 409, code: 'SCAN_PASS_CHANGED' });
    expect([seen.hit, seen.miss]).toEqual([1, 0]);
    expect(await okScans(p)).toEqual([]);
    expect(await gates(p)).toEqual([]);
  });

  it('a gate written by another scan admits once', async () => {
    const p = await rulesPass({ mode: 'single' });
    const a = await kit.scanner({ templateIds: [template] });
    const b = await kit.scanner({ templateIds: [template] });
    let won: ScanOutcome | undefined;
    const seen = await raced(a.headers, p, async () => {
      won = (await (await send(b.headers, p)).json()) as ScanOutcome;
    });
    expect(won?.kind).toBe('ok');
    expect(await seen.res.json()).toMatchObject({ kind: 'heads_up', reason: 'already_done' });
    expect(await okScans(p)).toHaveLength(1);
  });

  it('presence flipped by another scan admits once', async () => {
    const p = await rulesPass({ mode: 'in_out' });
    const a = await kit.scanner({ templateIds: [template], settings: { direction: 'in' } });
    const b = await kit.scanner({ templateIds: [template], settings: { direction: 'in' } });
    let won: ScanOutcome | undefined;
    const seen = await raced(a.headers, p, async () => {
      won = (await (await send(b.headers, p)).json()) as ScanOutcome;
    });
    expect(won?.kind).toBe('ok');
    expect(await seen.res.json()).toMatchObject({ kind: 'heads_up', reason: 'still_inside' });
    expect(await okScans(p)).toHaveLength(1);
    expect(
      await first(kit.env.DB, 'SELECT state FROM scan_presence WHERE pass_id=?', [p.id]),
    ).toEqual({ state: 'in' });
  });

  it('a keyset rotated before the claim: no scan is written', async () => {
    const s = await kit.scanner({ templateIds: [template] });
    const p = await kit.scanPass(template);
    const db = kit.env.DB;
    const keyset = await first<{ commitment: string }>(
      db,
      'SELECT commitment FROM credential_ref_keyset WHERE id=1',
    );
    const trigger = await first<{ sql: string }>(
      db,
      "SELECT sql FROM sqlite_master WHERE type='trigger' AND name='credential_ref_keyset_no_update'",
    );
    if (!keyset || !trigger) throw new Error('Missing keyset guard');
    await run(db, 'DROP TRIGGER credential_ref_keyset_no_update');
    const replacement = keyset.commitment === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64);
    try {
      const { result, fired } = await beforeBatch(
        kit.env,
        RACE_SCAN_CLAIM,
        (real) =>
          run(real, 'UPDATE credential_ref_keyset SET commitment=? WHERE id=1', [replacement]),
        () => send(s.headers, p),
      );
      expect(fired).toBe(true);
      expect(await result.json()).toMatchObject({ kind: 'refused', reason: 'not_found' });
      expect(await okScans(p)).toEqual([]);
      expect(await gates(p)).toEqual([]);
    } finally {
      await run(db, 'UPDATE credential_ref_keyset SET commitment=? WHERE id=1', [
        keyset.commitment,
      ]);
      await run(db, trigger.sql);
    }
  });
});

describe('two doors at the last place', () => {
  it('capacity 1: one admits, the other is capacity_full', async () => {
    const event = await kit.event({ templateIds: [template] });
    await run(kit.env.DB, 'UPDATE scan_events SET capacity=1 WHERE id=?', [event.id]);
    const a = await rulesPass({ mode: 'in_out', eventId: event.id });
    const b = await rulesPass({ mode: 'in_out', eventId: event.id });
    const doorA = await kit.scanner({ eventId: event.id, settings: { direction: 'in' } });
    const doorB = await kit.scanner({ eventId: event.id, settings: { direction: 'in' } });
    let won: ScanOutcome | undefined;
    const seen = await raced(doorA.headers, a, async () => {
      won = (await (await send(doorB.headers, b)).json()) as ScanOutcome;
    });
    expect(won?.kind).toBe('ok');
    expect(await seen.res.json()).toMatchObject({ kind: 'heads_up', reason: 'capacity_full' });
    expect(await okScans(a)).toEqual([]);
    expect(await okScans(b)).toHaveLength(1);
  });

  it.each([
    { hard: 1, stored: 0 },
    { hard: 0, stored: 1 },
  ])(
    'capacity lost at the commit with hard_limit $hard is stored overridable $stored',
    async ({ hard, stored }) => {
      const event = await kit.event({ templateIds: [template] });
      await run(kit.env.DB, 'UPDATE scan_events SET capacity=1, hard_limit=? WHERE id=?', [
        hard,
        event.id,
      ]);
      const a = await rulesPass({ mode: 'in_out', eventId: event.id });
      const b = await rulesPass({ mode: 'in_out', eventId: event.id });
      const doorA = await kit.scanner({ eventId: event.id, settings: { direction: 'in' } });
      const doorB = await kit.scanner({ eventId: event.id, settings: { direction: 'in' } });
      const seen = await raced(doorA.headers, a, async () => void (await send(doorB.headers, b)));
      expect(await seen.res.json()).toMatchObject({
        reason: 'capacity_full',
        refusalOverridable: stored === 1,
      });
      expect(
        (
          await first<{ refusal_overridable: number | null }>(
            kit.env.DB,
            "SELECT refusal_overridable FROM scans WHERE pass_id=? AND reason='capacity_full'",
            [a.id],
          )
        )?.refusal_overridable,
      ).toBe(stored);
    },
  );
});

describe('what the batch cannot answer is a miss with the same answer', () => {
  it('a day that turned between the claim and the attempt: the gate is the new day, a miss', async () => {
    const daily = await kit.scanTemplate('Spec daily', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'daily' }],
    });
    const p = await kit.scanPass(daily);
    const s = await kit.scanner({ templateIds: [daily] });
    const midnight = Math.ceil(baseline / 86_400_000) * 86_400_000;
    kit.clock.set(midnight - 1);
    const seen = await raced(s.headers, p, async () => void kit.clock.advance(2));
    expect(seen.res.status).toBe(200);
    expect(await seen.res.json()).toMatchObject({ kind: 'ok' });
    expect([seen.hit, seen.miss]).toEqual([0, 1]);
    expect(await gates(p)).toEqual([
      { scope: `day:${new Date(midnight + 1).toISOString().slice(0, 10)}` },
    ]);
  });

  it('an event that only the pass names is a miss and admits as before', async () => {
    const event = await kit.event({ templateIds: [template] });
    const p = await rulesPass({ mode: 'in_out', eventId: event.id });
    const s = await kit.scanner({ templateIds: [template] });
    const seen = await raced(s.headers, p, async () => undefined);
    expect(await seen.res.json()).toMatchObject({ kind: 'ok' });
    expect([seen.hit, seen.miss]).toEqual([0, 1]);
  });

  it('a display that reads the pass history is a miss and answers as before', async () => {
    const shown = await kit.scanTemplate('Spec history', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
      display: {
        v: 1,
        header: { title: 'Visit' },
        panels: [
          { id: 'p', rows: [{ id: 'r', type: 'history', source: 'scans', show: ['action'] }] },
        ],
      },
    });
    const p = await kit.scanPass(shown);
    const s = await kit.scanner({ templateIds: [shown] });
    const seen = await raced(s.headers, p, async () => undefined);
    expect(await seen.res.json()).toMatchObject({ kind: 'ok' });
    expect([seen.hit, seen.miss]).toEqual([0, 1]);
  });
});
