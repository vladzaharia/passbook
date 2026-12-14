import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';
import { staffScope, staffUsableAs, staffUsableParams, staffUsableSql } from './staff-usable.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);

const db = () => fixture.kit.env.DB;

async function practiceRow(creator: string | null, pin = '482913') {
  const k = fixture.kit;
  const staff = await makeScanStaff(k.fx, { orgId: k.org.id, role: 'manager', pin });
  // Move the real hash onto a practice row of the same id, so the PIN still verifies.
  const hash = (
    await first<{ pin_hash: string }>(db(), 'SELECT pin_hash FROM scan_staff WHERE id = ?', [
      staff.id,
    ])
  )?.pin_hash;
  await run(db(), 'DELETE FROM scan_staff WHERE id = ?', [staff.id]);
  const now = k.clock.now();
  await run(
    db(),
    `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_by,created_at,updated_at)
     VALUES (?,?,?,'manager',?,?,1,?,?,?)`,
    [staff.id, k.org.id, staff.name, hash ?? '', now, creator, now, now],
  );
  return staff;
}

/** A Test scanner whose scanning session was created by `creator`. */
async function testScanner(creator: string | null) {
  const k = fixture.kit;
  const sc = await k.scanner({ mode: 'test', settings: { staffSignIn: true } });
  const sessionId = `ses-${sc.id}`;
  await run(
    db(),
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at,created_by)
     SELECT ?,org_id,mode,name,'active','{}',settings,time_zone,created_at,updated_at,? FROM scanners WHERE id=?`,
    [sessionId, creator, sc.id],
  );
  await run(
    db(),
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [sessionId, sc.id],
  );
  return sc;
}

describe('named sign-in follows the session scope', () => {
  it("refuses another learner's practice row and accepts my own", async () => {
    const me = (await makeUser(fixture.kit.fx)).id;
    const other = (await makeUser(fixture.kit.fx)).id;
    const mine = await practiceRow(me);
    const theirs = await practiceRow(other, '736204');
    const sc = await testScanner(me);
    const refused = await fixture.signIn(sc.headers, theirs);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await fixture.binding(sc.id)).staffId ?? null).toBeNull();
    const accepted = await fixture.signIn(sc.headers, mine);
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect((await fixture.binding(sc.id)).staffId).toBe(mine.id);
  });
});

describe('the staff guard with a scope', () => {
  it('Live with a scope object refuses practice rows', () => {
    const scope = staffScope('live', 'sc-1');
    expect(staffUsableSql(scope, 's')).toBe('s.practice = 0');
    expect(staffUsableParams(scope)).toEqual([]);
  });

  it('binds the scanner id of a Test scope as a parameter', () => {
    const scope = staffScope('test', "x'y");
    expect(staffUsableSql(scope, 's')).not.toContain("x'y");
    expect(staffUsableSql(scope, 's')).toContain('?');
    expect(staffUsableParams(scope)).toEqual(["x'y"]);
    expect(staffUsableParams(staffScope('test', null))).toEqual([]);
  });

  it('the SQL form of staffUsableAs with a scanner scope matches the session creator only', async () => {
    const me = (await makeUser(fixture.kit.fx)).id;
    const other = (await makeUser(fixture.kit.fx)).id;
    const a = (await practiceRow(me, '111111')).id;
    const b = (await practiceRow(other, '222222')).id;
    const real = (await makeScanStaff(fixture.kit.fx, { orgId: fixture.kit.org.id })).id;
    const sam = `sam-${a}`;
    await run(
      db(),
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_at,updated_at)
       VALUES (?, ?, 'Sam Practice','manager','x',1,1,1,1)`,
      [sam, fixture.kit.org.id],
    );
    const own = await testScanner(me);
    const bs = await testScanner(other);
    const none = await testScanner(null);
    const ids = async (mode: string, scannerId: string) =>
      (
        await all<{ id: string }>(
          db(),
          `SELECT st.id FROM scan_staff st, (SELECT ? AS mode, ? AS sid) x
           WHERE st.id IN (?, ?, ?, ?) AND ${staffUsableAs('x.mode', 'st', 'x.sid')} ORDER BY st.id`,
          [mode, scannerId, a, b, sam, real],
        )
      ).map((r) => r.id);
    expect(await ids('test', own.id)).toEqual([a, sam, real].sort());
    expect(await ids('test', bs.id)).toEqual([b, sam, real].sort());
    expect(await ids('test', none.id)).toEqual([sam, real].sort());
    expect(await ids('live', own.id)).toEqual([real]);
  });
});
