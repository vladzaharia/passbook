import { expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/factories.ts';
import { practiceCodeDigest } from '../../../shared/contracts/scan-practice-kit.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { practicePrintCodes } from './practice-kit.ts';
import { PRACTICE_PASS_PERSONAS, spareTarget } from './practice-passes.ts';
import {
  headers,
  liveSession,
  NOW,
  releasedTemplate,
  staffMember,
  sync,
} from './practice-test-fixtures.ts';
import { RACE_PRACTICE_KIT_INSERT, RACE_PRACTICE_PASS_INSERT } from './race-tags.ts';
import {
  kit,
  request,
  setupPairingAuthorityFixture,
  templateId,
} from './repo-pairing-authority-split-test-fixtures.ts';
import { activeStaffCount } from './repo-practice-claims.ts';

setupPairingAuthorityFixture();

const SHARED = PRACTICE_PASS_PERSONAS.filter((p) => !p.perStaff).map((p) => p.id);

const count = async (sql: string, params: SqlValue[]) =>
  (await first<{ n: number }>(kit.env.DB, sql, params))?.n ?? 0;

/**
 * Holds the first kit insert and the first pass insert until both syncs reach each, so they really
 * overlap: both make a mirror before either stores its kit, and both sign the first spare before either
 * keeps it.
 */
async function overlapping<T>(call: () => Promise<T>): Promise<T> {
  const db = kit.env.DB;
  const gate = () => {
    let open = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { waiting: 0, open, opened };
  };
  const kitGate = gate();
  const passGate = gate();
  const hold = async (sql: string) => {
    const g = sql.includes(RACE_PRACTICE_KIT_INSERT)
      ? kitGate
      : sql.includes(RACE_PRACTICE_PASS_INSERT)
        ? passGate
        : null;
    if (!g || g.waiting >= 2) return;
    if (++g.waiting === 2) g.open();
    await g.opened;
  };
  const wrap = (native: D1PreparedStatement, sql: string): D1PreparedStatement =>
    new Proxy(native, {
      get(target, prop) {
        if (prop === 'bind') return (...v: unknown[]) => wrap(target.bind(...v), sql);
        if (prop === 'run' || prop === 'first' || prop === 'all')
          return async (...args: never[]) => {
            await hold(sql);
            return (target[prop] as (...a: never[]) => unknown)(...args);
          };
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  Object.assign(kit.env, {
    DB: new Proxy(db, {
      get(target, prop) {
        if (prop === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql);
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  });
  try {
    return await call();
  } finally {
    Object.assign(kit.env, { DB: db });
  }
}

it('sends salted digests, never a scan code; the print pack reads the codes server-side', async () => {
  const sessionId = await liveSession();
  const staffId = await staffMember('Kai');
  const { body } = await sync(await headers(), sessionId, staffId);
  expect(JSON.stringify(body)).not.toMatch(/"scanCode"/);
  expect(body.codeSalt.length).toBeGreaterThanOrEqual(32);
  const codes = await practicePrintCodes(kit.ctx, kit.org.id, sessionId, staffId);
  // The kit also carries the shared print passes (no person) of p1 and p9, by digest.
  const shared = body.passes.filter(
    (p) => p.staffId === null && ['p1', 'p9'].includes(p.personaId),
  );
  expect(shared.map((p) => p.personaId).sort()).toEqual(['p1', 'p9']);
  expect(codes.map((c) => c.passId).sort()).toEqual(
    body.passes
      .filter((p) => p.staffId !== null || !['p1', 'p9'].includes(p.personaId))
      .map((p) => p.passId)
      .sort(),
  );
  for (const c of codes) {
    const digest = await practiceCodeDigest(body.codeSalt, c.scanCode);
    expect(body.passes.find((p) => p.passId === c.passId)?.codeDigest).toBe(digest);
  }
  expect(await practiceCodeDigest(body.codeSalt, body.notFoundCode)).not.toBeOneOf(
    body.passes.map((p) => p.codeDigest),
  );
  const other = await sync(await headers(), await liveSession());
  expect(other.body.codeSalt).not.toBe(body.codeSalt);
});

it('creates a labelled Test mirror with every scanned persona and leaves Live untouched', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const staffId = await staffMember('Sam');
  const livePasses = await count("SELECT COUNT(*) AS n FROM passes WHERE mode='live'", []);
  const { status, body } = await sync(h, sessionId, staffId);
  expect(status).toBe(200);
  expect(body.edition).toMatch(/^[0-9A-F]{4}$/);
  expect(body.notFoundCode).toBeTruthy();
  expect(body.refill).toBe(false);
  expect(body.passes.map((p) => p.personaId).sort()).toEqual(
    [...SHARED, 'forms', 'p1', 'p1', 'p9', 'p9'].sort(),
  );
  expect(body.passes.every((p) => p.mark === 'Practice' && p.codeDigest)).toBe(true);
  expect(
    body.passes
      .filter((p) => p.staffId === staffId)
      .map((p) => p.personaId)
      .sort(),
  ).toEqual(['p1', 'p9']);
  const mirror = await first<{ mode: string; accepts: string }>(
    kit.env.DB,
    'SELECT mode,accepts FROM scanning_sessions WHERE id=?',
    [body.testSessionId],
  );
  expect(mirror?.mode).toBe('test');
  expect(JSON.parse(mirror?.accepts ?? '{}').templateIds).toEqual([templateId]);
  const rows = await all<{ mode: string; status: string; id: string }>(
    kit.env.DB,
    'SELECT p.mode,p.status,p.id FROM passes p JOIN scan_practice_passes pp ON pp.pass_id=p.id WHERE pp.live_session_id=?',
    [sessionId],
  );
  // Shared, plus a full set of spares and one print pass for each per-staff persona (one of each now claimed).
  expect(rows).toHaveLength(
    SHARED.length + 1 + 2 + 2 * spareTarget(await activeStaffCount(kit.env.DB, kit.org.id)),
  );
  expect(rows.every((r) => r.mode === 'test')).toBe(true);
  const jordan = body.passes.find((p) => p.personaId === 'p2');
  expect(rows.find((r) => r.id === jordan?.passId)?.status).toBe('voided');
  expect(await count("SELECT COUNT(*) AS n FROM passes WHERE mode='live'", [])).toBe(livePasses);
});

it('re-syncs the same mirror, lists unreleased templates and keeps the name in bounds', async () => {
  const h = await headers();
  const sessionId = await liveSession(
    { templateIds: [templateId, 'tpl-unreleased'] },
    kit.org.id,
    'N'.repeat(80),
  );
  const one = (await sync(h, sessionId)).body;
  await run(kit.env.DB, `UPDATE scanning_sessions SET time_zone='America/Chicago' WHERE id=?`, [
    sessionId,
  ]);
  const two = (await sync(h, sessionId)).body;
  expect(two.testSessionId).toBe(one.testSessionId);
  expect(two.edition).not.toBe(one.edition);
  expect(two.unmirroredTemplateIds).toEqual(['tpl-unreleased']);
  const mirror = await first<{ time_zone: string; name: string }>(
    kit.env.DB,
    'SELECT time_zone,name FROM scanning_sessions WHERE id=?',
    [two.testSessionId],
  );
  expect(mirror?.time_zone).toBe('America/Chicago');
  expect(mirror?.name.length).toBeLessThanOrEqual(80);
  expect(mirror?.name.endsWith(' (Practice)')).toBe(true);
});

it('recreates a deleted mirror and repairs a reactivated Jordan', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const one = (await sync(h, sessionId)).body;
  await run(kit.env.DB, 'UPDATE scanning_sessions SET deleted_at=? WHERE id=?', [
    NOW,
    one.testSessionId,
  ]);
  const jordan = one.passes.find((p) => p.personaId === 'p2')?.passId;
  await run(kit.env.DB, "UPDATE passes SET status='active' WHERE id=?", [jordan]);
  const two = await sync(h, sessionId);
  expect(two.status).toBe(200);
  expect(two.body.testSessionId).not.toBe(one.testSessionId);
  expect(await first(kit.env.DB, 'SELECT status FROM passes WHERE id=?', [jordan])).toEqual({
    status: 'voided',
  });
});

it('runs two first syncs at once into one kit and one pass per shared persona', async () => {
  const h = await headers();
  const sessionId = await liveSession(undefined, undefined, 'Race door');
  const unregistered = (status: string) =>
    count(
      `SELECT COUNT(*) AS n FROM passes WHERE org_id=? AND mode='test' AND status=?
       AND template_id=? AND id NOT IN (SELECT pass_id FROM scan_practice_passes)`,
      [kit.org.id, status, templateId],
    );
  const voidedBefore = await unregistered('voided');
  const [a, b] = await overlapping(() => Promise.all([sync(h, sessionId), sync(h, sessionId)]));
  expect([a.status, b.status]).toEqual([200, 200]);
  expect(
    await count('SELECT COUNT(*) AS n FROM scan_practice_kits WHERE live_session_id=?', [
      sessionId,
    ]),
  ).toBe(1);
  const active = await all<{ n: number }>(
    kit.env.DB,
    `SELECT COUNT(*) AS n FROM scan_practice_passes WHERE live_session_id=? AND slot=0
     AND staff_id IS NULL AND archived_at IS NULL GROUP BY persona_id`,
    [sessionId],
  );
  expect(active).toHaveLength(SHARED.length + 1);
  expect(active.every((r) => r.n === 1)).toBe(true);
  // The loser ended its own mirror.
  expect(
    await count(
      `SELECT COUNT(*) AS n FROM scanning_sessions WHERE org_id=? AND mode='test' AND status='ended'
       AND name='Race door (Practice)'`,
      [kit.org.id],
    ),
  ).toBe(1);
  // A losing sync voids the passes it signed; none is left active and unregistered.
  expect(await unregistered('voided')).toBeGreaterThan(voidedBefore);
  expect(await unregistered('active')).toBe(0);
});

it('refuses Live mode with its code, a member without rights, and other orgs', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const live = await sync({ ...h, 'x-passbook-mode': 'live' }, sessionId);
  expect(live.status).toBe(422);
  expect(live.body.code).toBe('PRACTICE_TEST_MODE');
  const reader = await headers(['read_only']);
  expect((await sync(reader, sessionId)).status).toBe(403);
  const other = await makeOrg(kit.fx);
  const foreign = await liveSession(undefined, other.id);
  expect((await sync(h, foreign)).status).toBe(404);
  const foreignStaff = await staffMember('Lou', other.id);
  const wrong = await sync(h, sessionId, foreignStaff);
  expect(wrong.status).toBe(404);
  expect(wrong.body.code).toBe('SCAN_STAFF_NOT_FOUND');
});

it('resets a person to a new generation and shows their practice scans', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const staffId = await staffMember('Alex');
  const { body } = await sync(h, sessionId, staffId);
  const taylor = body.passes.find((p) => p.personaId === 'p1' && p.staffId === staffId);
  await run(
    kit.env.DB,
    `INSERT INTO scans (id,org_id,mode,pass_id,actor_type,actor_id,actor_key,staff_id,idempotency_key,
       request_hash,method,state,outcome,session_id,at)
     VALUES ('scan-practice-1',?,'test',?,'scanner','s1','s:s1',?,'k1','h','camera','done','ok',?,?)`,
    [kit.org.id, taylor?.passId, staffId, body.testSessionId, NOW],
  );
  const reset = await request(
    'POST',
    `/scan-practice/kits/${sessionId}/staff/${staffId}/reset`,
    h,
    { chapter: 'ins_outs' },
  );
  expect(reset.status).toBe(200);
  const after = (await reset.json()) as typeof body;
  const fresh = after.passes.find((p) => p.personaId === 'p1' && p.staffId === staffId);
  expect(fresh?.generation).toBe(2);
  expect(fresh?.passId).not.toBe(taylor?.passId);
  const history = await request(
    'GET',
    `/scan-practice/kits/${sessionId}/staff/${staffId}/history`,
    h,
  );
  expect(history.status).toBe(200);
  expect(await history.json()).toEqual({
    scans: [
      {
        scanId: 'scan-practice-1',
        at: NOW,
        personaId: 'p1',
        outcome: 'ok',
        reason: null,
        mark: 'Practice',
      },
    ],
    resets: 1,
  });
  expect(
    await count("SELECT COUNT(*) AS n FROM scans WHERE mode='live' AND session_id=?", [sessionId]),
  ).toBe(0);
});

it('makes one forms pass per mirrored template, none for an unmirrored one, and none twice', async () => {
  const h = await headers();
  const other = await releasedTemplate('Second sample');
  const sessionId = await liveSession({ templateIds: [templateId, other, 'tpl-unreleased'] });
  const formsQ =
    "SELECT pass_id, template_id, staff_id, archived_at FROM scan_practice_passes WHERE live_session_id=? AND persona_id='forms'";
  const forms = (active: boolean) =>
    all<{
      pass_id: string;
      template_id: string;
      staff_id: string | null;
      archived_at: number | null;
    }>(kit.env.DB, `${formsQ} AND archived_at IS ${active ? '' : 'NOT '}NULL`, [sessionId]);
  const one = await sync(h, sessionId);
  expect(one.status).toBe(200);
  const first1 = await forms(true);
  expect(first1.map((r) => r.template_id).sort()).toEqual([templateId, other].sort());
  expect(first1.every((r) => r.staff_id === null)).toBe(true);
  expect(one.body.unmirroredTemplateIds).toEqual(['tpl-unreleased']);
  await sync(h, sessionId);
  expect((await forms(true)).map((r) => r.pass_id).sort()).toEqual(
    first1.map((r) => r.pass_id).sort(),
  );
  const staffId = await staffMember('Forms Reset');
  const reset = await request(
    'POST',
    `/scan-practice/kits/${sessionId}/staff/${staffId}/reset`,
    h,
    {},
  );
  expect(reset.status).toBe(200);
  const fresh = await forms(true);
  expect(fresh).toHaveLength(2);
  expect(fresh.some((r) => first1.some((o) => o.pass_id === r.pass_id))).toBe(false);
  expect(await forms(false)).toHaveLength(2);
});

it("links Drew's pass to the practice manager as a badge, once, across syncs", async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const { body } = await sync(h, sessionId);
  await sync(h, sessionId);
  const drew = body.passes.find((p) => p.personaId === 'drew');
  const links = await all<{ pass_id: string; practice: number; mode: string }>(
    kit.env.DB,
    `SELECT b.pass_id, s.practice, b.mode FROM scan_staff_badges b JOIN scan_staff s ON s.id = b.staff_id
      WHERE b.org_id = ? AND b.ended_at IS NULL AND b.pass_id = ?`,
    [kit.org.id, drew?.passId ?? ''],
  );
  expect(links).toEqual([{ pass_id: drew?.passId, practice: 1, mode: 'test' }]);
});
