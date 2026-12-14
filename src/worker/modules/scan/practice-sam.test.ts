import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PRACTICE_MANAGER_PIN } from '../../../shared/staff-training/personas.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { findPracticeManager, practicePinApprover } from './practice-manager.ts';
import { PRACTICE_RESPONDER_DELAY_MS, respondIfDue } from './practice-responder.ts';
import { headers, liveSession, staffMember, sync } from './practice-test-fixtures.ts';
import { managersStmt } from './repo-counts.ts';
import { helpById, insertHelp } from './repo-help.ts';
import {
  kit,
  setupPairingAuthorityFixture,
  templateId,
} from './repo-pairing-authority-split-test-fixtures.ts';
import { staffListStmt } from './repo-session.ts';
import { activeStaff } from './repo-setup-intent.ts';
import { onlyApproverCheck, pinOnlyCandidatesStatement } from './repo-staff.ts';
import { staffTarget } from './staff-admin.ts';

setupPairingAuthorityFixture();

const PIN = PRACTICE_MANAGER_PIN;
let seq = 0;

async function mirror() {
  const live = await liveSession();
  const { body } = await sync(await headers(), live);
  const pass = body.passes[0]?.passId ?? '';
  return { live, test: body.testSessionId, pass };
}

async function raised(over: {
  mode?: 'live' | 'test';
  session: string;
  pass: string | null;
  kind?: 'approval' | 'help';
  orgId?: string;
}) {
  const id = `help-${seq++}-${kit.fx.ids.token(6)}`;
  const now = kit.clock.now();
  const kind = over.kind ?? 'approval';
  await insertHelp(kit.env.DB, {
    id,
    orgId: over.orgId ?? kit.org.id,
    mode: over.mode ?? 'test',
    sessionId: over.session,
    zoneId: null,
    requesterScannerId: `scanner-${id}`,
    requesterStaffId: null,
    requesterRole: 'door',
    kind,
    topic: kind === 'help' ? 'scanner_help' : 'act',
    needs: 'manager',
    requestHash: null,
    passId: over.pass,
    templateId,
    scanId: null,
    reasonCode: null,
    actionId: null,
    actionKind: null,
    amount: null,
    max: null,
    raisedAt: now,
    expiresAt: now + 120_000,
    idempotencyKey: id,
  });
  return id;
}

const read = async (id: string) =>
  (await helpById(kit.env.DB, kit.org.id, 'test', id)) ??
  (await helpById(kit.env.DB, kit.org.id, 'live', id));

describe('practice responder', () => {
  it('approves a practice request three seconds after it was raised, as Sam', async () => {
    const m = await mirror();
    const id = await raised({ session: m.test, pass: m.pass });
    const row = await read(id);
    if (!row) throw new Error('no row');
    expect(await respondIfDue(kit.ctx, row)).toBe(false);
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS);
    expect(await respondIfDue(kit.ctx, row)).toBe(true);
    const done = await read(id);
    const sam = await findPracticeManager(kit.ctx, kit.org.id);
    expect(done).toMatchObject({
      state: 'approved',
      resolved_by: 'responder',
      decided_by_staff_id: sam.id,
      decided_by_scanner_id: row.requester_scanner_id,
      decided_by_user_id: null,
      decided_level: 'top',
    });
    expect(done?.grant_expires_at).toBeGreaterThan(kit.clock.now());
    const audit = await all<{ action: string }>(
      kit.env.DB,
      "SELECT action FROM audit_log WHERE target_id = ? AND action = 'scan.practice_approved'",
      [id],
    );
    expect(audit).toHaveLength(1);
    // A second look changes nothing.
    const fresh = await read(id);
    expect(fresh && (await respondIfDue(kit.ctx, fresh))).toBe(false);
  });

  it('never answers a Live request, even on the live session of a kit', async () => {
    const m = await mirror();
    const id = await raised({ mode: 'live', session: m.live, pass: m.pass });
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS * 2);
    const row = await read(id);
    expect(row && (await respondIfDue(kit.ctx, row))).toBe(false);
    expect((await read(id))?.state).toBe('open');
  });

  it('never answers a Test session that is not a practice mirror', async () => {
    const m = await mirror();
    const other = `test-${kit.fx.ids.token(6)}`;
    const id = await raised({ session: other, pass: m.pass });
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS * 2);
    const row = await read(id);
    expect(row && (await respondIfDue(kit.ctx, row))).toBe(false);
    expect((await read(id))?.state).toBe('open');
  });

  it('never answers for a pass that is not a practice pass of the kit, or a help request', async () => {
    const m = await mirror();
    const real = await kit.scanPass(templateId, {});
    const forReal = await raised({ session: m.test, pass: real.id });
    const noPass = await raised({ session: m.test, pass: null });
    const help = await raised({ session: m.test, pass: m.pass, kind: 'help' });
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS * 2);
    for (const id of [forReal, noPass, help]) {
      const row = await read(id);
      expect(row && (await respondIfDue(kit.ctx, row))).toBe(false);
      expect((await read(id))?.state).toBe('open');
    }
  });

  it('never answers across orgs: another org’s request naming this kit stays open', async () => {
    const m = await mirror();
    const foreign = await first<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM orgs WHERE id <> ? LIMIT 1',
      [kit.org.id],
    );
    if (!foreign) return;
    const id = await raised({ session: m.test, pass: m.pass, orgId: foreign.id });
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS * 2);
    const row = await helpById(kit.env.DB, foreign.id, 'test', id);
    expect(row && (await respondIfDue(kit.ctx, row))).toBe(false);
  });
});

describe('practice PIN', () => {
  it('names Sam only on a Test device in a practice mirror', async () => {
    const m = await mirror();
    const scope = { orgId: kit.org.id, mode: 'test', sessionId: m.test };
    const sam = await practicePinApprover(kit.ctx, scope, PIN);
    expect(sam).toMatchObject({ role: 'manager' });
    expect(await practicePinApprover(kit.ctx, scope, '246-810')).toMatchObject({ id: sam?.id });
    expect(await practicePinApprover(kit.ctx, scope, '246811')).toBeNull();
    expect(await practicePinApprover(kit.ctx, { ...scope, mode: 'live' }, PIN)).toBeNull();
    expect(await practicePinApprover(kit.ctx, { ...scope, sessionId: m.live }, PIN)).toBeNull();
    expect(await practicePinApprover(kit.ctx, { ...scope, sessionId: null }, PIN)).toBeNull();
    expect(await practicePinApprover(kit.ctx, { ...scope, orgId: 'other-org' }, PIN)).toBeNull();
  });

  it('moves no lockout counter and leaves no trace of a real PIN', async () => {
    const m = await mirror();
    const before = await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM counters');
    for (let i = 0; i < 12; i++)
      await practicePinApprover(
        kit.ctx,
        { orgId: kit.org.id, mode: 'test', sessionId: m.test },
        PIN,
      );
    for (let i = 0; i < 12; i++)
      await practicePinApprover(
        kit.ctx,
        { orgId: kit.org.id, mode: 'live', sessionId: m.live },
        '123456',
      );
    const after = await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM counters');
    expect(after?.n).toBe(before?.n);
  });
});

describe('Sam Practice', () => {
  it('is one manager row per org, outside Live counts and PIN-only lookup, with a PIN no flow accepts', async () => {
    const a = await findPracticeManager(kit.ctx, kit.org.id);
    const b = await findPracticeManager(kit.ctx, kit.org.id);
    expect(b.id).toBe(a.id);
    const rows = await all<{ pin_tag: string | null; practice: number; role: string }>(
      kit.env.DB,
      'SELECT pin_tag, practice, role FROM scan_staff WHERE org_id = ? AND practice = 1',
      [kit.org.id],
    );
    expect(rows).toEqual([{ pin_tag: null, practice: 1, role: 'manager' }]);
    const found = await pinOnlyCandidatesStatement(kit.env.DB, kit.org.id, 'any-tag', 'live').all<{
      id: string;
    }>();
    expect(found.results.some((r) => r.id === a.id)).toBe(false);
    await expect(
      run(
        kit.env.DB,
        `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_at,updated_at)
         VALUES ('dup',?,'Second','manager','x',1,1,1,1)`,
        [kit.org.id],
      ),
    ).rejects.toThrow();
  });

  it('takes a second name when a real person already holds the first', async () => {
    const org = kit.org.id;
    const live = await liveSession();
    await run(kit.env.DB, 'DELETE FROM scan_staff WHERE org_id = ? AND practice = 1', [org]);
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,created_at,updated_at)
       VALUES (?, ?, 'Sam Practice','door','x',1,1,1)`,
      [`real-${kit.fx.ids.token(6)}`, org],
    );
    await sync(await headers(), live);
    const sam = await findPracticeManager(kit.ctx, org);
    const row = await first<{ name: string }>(
      kit.env.DB,
      'SELECT name FROM scan_staff WHERE id = ?',
      [sam.id],
    );
    expect(row?.name).toBe('Sam Practice (practice)');
  });

  it('is made by a kit sync, with the audit row, and stays Test-mirror only', async () => {
    const org = kit.org.id;
    await run(kit.env.DB, 'DELETE FROM scan_staff WHERE org_id = ? AND practice = 1', [org]);
    await mirror();
    const rows = await all<{ pin_tag: string | null; practice: number; id: string }>(
      kit.env.DB,
      'SELECT id, pin_tag, practice FROM scan_staff WHERE org_id = ? AND practice = 1',
      [org],
    );
    expect(rows).toMatchObject([{ pin_tag: null, practice: 1 }]);
    const audit = await all<{ action: string }>(
      kit.env.DB,
      "SELECT action FROM audit_log WHERE target_id = ? AND action = 'scan_staff.create'",
      [rows[0]?.id],
    );
    expect(audit).toHaveLength(1);
  });

  it('is not made on first use: the responder and the PIN never write scan_staff', async () => {
    const m = await mirror();
    const id = await raised({ session: m.test, pass: m.pass });
    const count = () =>
      first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ?', [
        kit.org.id,
      ]);
    const before = await count();
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS);
    const row = await read(id);
    if (row) await respondIfDue(kit.ctx, row);
    await practicePinApprover(kit.ctx, { orgId: kit.org.id, mode: 'test', sessionId: m.test }, PIN);
    expect(await count()).toEqual(before);
  });

  it('refuses with a stable code and leaves the request open when Sam is missing', async () => {
    const m = await mirror();
    const id = await raised({ session: m.test, pass: m.pass });
    await run(kit.env.DB, 'DELETE FROM scan_staff WHERE org_id = ? AND practice = 1', [kit.org.id]);
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS);
    const row = await read(id);
    if (!row) throw new Error('no row');
    await expect(respondIfDue(kit.ctx, row)).rejects.toMatchObject({
      code: 'PRACTICE_MANAGER_UNAVAILABLE',
    });
    await expect(findPracticeManager(kit.ctx, kit.org.id)).rejects.toMatchObject({
      code: 'PRACTICE_MANAGER_UNAVAILABLE',
    });
    expect((await read(id))?.state).toBe('open');
    const none = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id = ? AND practice = 1',
      [kit.org.id],
    );
    expect(none?.n).toBe(0);
  });
});

describe('Sam Practice stays out of Live', () => {
  beforeEach(async () => {
    await sync(await headers(), await liveSession());
  });

  it('is left out of the sign-in roster and the approvals check', async () => {
    const sam = await findPracticeManager(kit.ctx, kit.org.id);
    const roster = await staffListStmt(kit.env.DB, kit.org.id, 'live').all<{ id: string }>();
    expect(roster.results.some((r) => r.id === sam.id)).toBe(false);
    const active = (
      await all<{ id: string }>(
        kit.env.DB,
        'SELECT id FROM scan_staff WHERE org_id = ? AND practice = 0 AND disabled_at IS NULL',
        [kit.org.id],
      )
    ).map((r) => r.id);
    for (const id of active)
      await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [id]);
    const has = await managersStmt(kit.env.DB, kit.org.id, 'live').first<{ has: number }>();
    for (const id of active)
      await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = NULL WHERE id = ?', [id]);
    expect(has?.has).toBe(0);
  });

  it('refuses every admin write: the account is not found', async () => {
    const sam = await findPracticeManager(kit.ctx, kit.org.id);
    expect(await staffTarget(kit.ctx, kit.org.id, sam.id)).toBeNull();
  });

  it('leaves a sole real manager alone to approve, and out of the setup intent', async () => {
    const sam = await findPracticeManager(kit.ctx, kit.org.id);
    const real = await all<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM scan_staff WHERE org_id = ? AND practice = 0 AND disabled_at IS NULL',
      [kit.org.id],
    );
    for (const r of real)
      await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [r.id]);
    const solo = await staffMember('Only Manager');
    await run(kit.env.DB, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [solo]);
    const values: SqlValue[] = [];
    const sql = onlyApproverCheck(kit.org.id, solo, 'live', true).ok(
      {
        bind: (v: SqlValue) => {
          values.push(v);
          return '?';
        },
      } as never,
      'org' as never,
    );
    const alone = await first<{ ok: number }>(kit.env.DB, `SELECT ${sql} AS ok`, values as never);
    const intent = (await activeStaff(kit.env.DB, kit.org.id)).map((r) => r.id);
    for (const r of real)
      await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = NULL WHERE id = ?', [r.id]);
    expect(alone?.ok).toBe(1);
    expect(intent).not.toContain(sam.id);
  });

  it('cannot change its practice flag', async () => {
    const sam = await findPracticeManager(kit.ctx, kit.org.id);
    await expect(
      run(kit.env.DB, 'UPDATE scan_staff SET practice = 0 WHERE id = ?', [sam.id]),
    ).rejects.toThrow(/scan_staff identity is immutable/);
  });

  it('is made again after it is disabled', async () => {
    const old = await findPracticeManager(kit.ctx, kit.org.id);
    await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [old.id]);
    const live = await liveSession();
    await sync(await headers(), live);
    const fresh = await findPracticeManager(kit.ctx, kit.org.id);
    expect(fresh.id).not.toBe(old.id);
  });

  it('answers the practice PIN only for a practice pass', async () => {
    const m = await mirror();
    const scope = { orgId: kit.org.id, mode: 'test', sessionId: m.test };
    expect(await practicePinApprover(kit.ctx, { ...scope, passId: m.pass }, PIN)).not.toBeNull();
    expect(await practicePinApprover(kit.ctx, { ...scope, passId: 'real-pass' }, PIN)).toBeNull();
  });

  it('never answers a request a real manager has claimed', async () => {
    const m = await mirror();
    const id = await raised({ session: m.test, pass: m.pass });
    await run(kit.env.DB, "UPDATE scan_help_requests SET state = 'claimed' WHERE id = ?", [id]);
    kit.clock.advance(PRACTICE_RESPONDER_DELAY_MS);
    const row = await read(id);
    if (!row) throw new Error('no row');
    expect(await respondIfDue(kit.ctx, row)).toBe(false);
  });
});

beforeAll(() => undefined);
