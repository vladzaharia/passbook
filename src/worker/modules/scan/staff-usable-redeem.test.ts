import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { Binds } from '../../platform/authority-principal.ts';
import { first, run } from '../../platform/db.ts';
import { tpl } from './act-test-fixtures.ts';
import { kit, makeHelpSession, setupActionFixture } from './help-raise-test-fixtures.ts';
import { redeemCheck } from './repo-redeem-grant.ts';

beforeAll(setupActionFixture);

const db = () => kit.env.DB;

describe('redeeming a help approval by a practice manager', () => {
  async function holds(
    creator: string | null,
    sessionCreator: string | null,
    mode: 'live' | 'test',
  ) {
    const w = await makeHelpSession({ mode });
    // The creator is fixed once a session exists, so the requester moves to a session made by `sessionCreator`.
    const sessionId = `ses-${kit.fx.ids.token(8)}`;
    await run(
      db(),
      `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at,created_by)
       SELECT ?,org_id,mode,name,'active',accepts,settings,time_zone,created_at,updated_at,? FROM scanning_sessions WHERE id=?`,
      [sessionId, sessionCreator, w.sessionId],
    );
    await run(db(), 'UPDATE scanning_devices SET session_id = ? WHERE scanner_id = ?', [
      sessionId,
      w.first.id,
    ]);
    await run(
      db(),
      'UPDATE scanners SET staff_id = NULL WHERE staff_id IN (SELECT id FROM scan_staff WHERE practice = 1)',
    );
    await run(db(), 'DELETE FROM scan_staff WHERE org_id = ? AND practice = 1', [kit.org.id]);
    const practiceId = `pr-${kit.fx.ids.token(8)}`;
    const now = kit.clock.now();
    await run(
      db(),
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_by,created_at,updated_at)
       VALUES (?,?,?,'manager','x',?,1,?,?,?)`,
      [practiceId, kit.org.id, `Practice ${practiceId}`, now, creator, now, now],
    );
    const other = await w.device('scan');
    const pass = await kit.scanPass(tpl, {}, { mode });
    const id = kit.fx.ids.id();
    const epoch =
      (
        await first<{ auth_epoch: number }>(
          db(),
          'SELECT auth_epoch FROM scan_staff WHERE id = ?',
          [practiceId],
        )
      )?.auth_epoch ?? 0;
    await run(
      db(),
      `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, state,
         pass_id, raised_at, expires_at, grant_expires_at, idempotency_key, version, request_hash,
         decided_by_staff_id, decided_by_scanner_id, decided_auth_epoch)
       VALUES (?, ?, ?, ?, ?, 'approval', 'act', 'manager', 'approved', ?, ?, ?, ?, ?, 1, 'rh', ?, ?, ?)`,
      [
        id,
        kit.org.id,
        mode,
        sessionId,
        w.first.id,
        pass.id,
        now,
        now + 60_000,
        now + 60_000,
        kit.fx.ids.token(),
        practiceId,
        other.id,
        epoch,
      ],
    );
    const b = new Binds();
    const sql = redeemCheck(
      kit.org.id,
      mode,
      { id: practiceId, authEpoch: epoch },
      {
        requestId: id,
        requesterScannerId: w.first.id,
        requestHash: 'rh',
        passId: pass.id,
        needs: 'manager',
        scanId: 'scan-1',
      },
      now,
    ).ok(b, 'org_mode');
    return (
      (
        await first<{ ok: number }>(
          db(),
          `SELECT ${sql} AS ok FROM (SELECT ? AS org_id, ? AS mode) a`,
          [...b.params, kit.org.id, mode],
        )
      )?.ok === 1
    );
  }

  it("works on the learner's own Test session, not another learner's, not on Live", async () => {
    const me = (await makeUser(kit.fx)).id;
    const other = (await makeUser(kit.fx)).id;
    expect(await holds(me, me, 'test')).toBe(true);
    expect(await holds(me, other, 'test')).toBe(false);
    expect(await holds(me, null, 'test')).toBe(false);
    expect(await holds(me, me, 'live')).toBe(false);
    expect(await holds(null, other, 'test')).toBe(true);
  });
});
