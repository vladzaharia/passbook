import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanner, makeUser } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { createJobContext, createServiceContext } from '../../platform/service-context.ts';
import { discardPracticeStaff, PRACTICE_IDLE_MS, sweepPracticeStaff } from './practice-staff.ts';
import { activeStaff } from './repo-setup-intent.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';
import { staffScope, staffUsableParams, staffUsableSql } from './staff-usable.ts';

const kit = setupStaffAdminTestKit();
let other: string;
beforeEach(async () => {
  other = (await makeUser(kit.f)).id;
  await kit.seedAdmin(other);
});

const mine = () => kit.admin('test');
const theirs = () => kit.admin('test', other);
const body = (name = 'Practice Pat') => ({
  orgId: kit.orgId,
  name,
  role: 'door',
  practice: true,
});

async function made(headers = mine(), name?: string) {
  const res = await kit.send('POST', '', body(name), headers);
  expect(res.status).toBe(201);
  return (await res.json()) as { staff: { id: string; practice?: boolean }; pin: string };
}

const present = async (...ids: string[]) =>
  (
    await all<{ id: string }>(
      kit.env.DB,
      `SELECT id FROM scan_staff WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
      ids,
    )
  ).map((r) => r.id);

describe('practice staff admin', () => {
  it('is refused outside Test for create, reset, reveal and role', async () => {
    const live = await kit.send('POST', '', body('Live Lee'), kit.admin('live'));
    expect(live.status).toBe(403);
    expect(await kit.codeOf(live)).toBe('STAFF_PRACTICE_TEST_ONLY');
    const { staff } = await made();
    const reset = await kit.send('POST', kit.resetPath(staff.id), undefined, kit.admin('live'));
    expect(reset.status).toBe(403);
    expect(await kit.codeOf(reset)).toBe('STAFF_PRACTICE_TEST_ONLY');
    const role = await kit.send(
      'PATCH',
      kit.itemPath(staff.id),
      { role: 'manager' },
      kit.admin('live'),
    );
    expect(role.status).toBe(403);
    expect(await kit.codeOf(role)).toBe('STAFF_PRACTICE_TEST_ONLY');
  });

  it('creates, resets, reveals once and changes the role in Test', async () => {
    const created = await made();
    expect(created.pin).toMatch(/^\d+$/);
    expect(created.staff.practice).toBe(true);
    const reset = await kit.send('POST', kit.resetPath(created.staff.id), undefined, mine());
    expect(reset.status).toBe(200);
    const { pin } = (await reset.json()) as { pin: string };
    expect(pin).not.toBe(created.pin);
    const stored = await first<{ pin_hash: string }>(
      kit.env.DB,
      'SELECT pin_hash FROM scan_staff WHERE id = ?',
      [created.staff.id],
    );
    expect(stored?.pin_hash).not.toContain(pin);
    const role = await kit.send(
      'PATCH',
      kit.itemPath(created.staff.id),
      { role: 'manager' },
      mine(),
    );
    expect(role.status).toBe(200);
    const again = await kit.send('POST', '', body('Second'), mine());
    expect(again.status).toBe(409);
    expect(await kit.codeOf(again)).toBe('STAFF_PRACTICE_EXISTS');
  });

  it('hides one learner’s rows from another and refuses their changes', async () => {
    const { staff } = await made();
    const listed = await kit.list(kit.orgId, 'test');
    expect(listed.find((s) => s.id === staff.id)?.practice).toBe(true);
    const seen = (await (await kit.send('GET', kit.query(), undefined, theirs())).json()) as {
      items: { id: string }[];
    };
    expect(seen.items.map((s) => s.id)).not.toContain(staff.id);
    for (const [method, path, payload] of [
      ['PATCH', kit.itemPath(staff.id), { role: 'manager' }],
      ['POST', kit.resetPath(staff.id), undefined],
    ] as const) {
      const res = await kit.send(method, path, payload, theirs());
      expect(res.status).toBe(404);
    }
    const live = await kit.list(kit.orgId, 'live');
    expect(live.map((s) => s.id)).not.toContain(staff.id);
  });

  it('leaves practice rows out of seats and counts', async () => {
    const { staff } = await made();
    expect((await activeStaff(kit.env.DB, kit.orgId)).map((s) => s.id)).not.toContain(staff.id);
  });

  it('writes an audit row with no PIN and no name', async () => {
    const created = await made(mine(), 'Secretname');
    const reset = await kit.send('POST', kit.resetPath(created.staff.id), undefined, mine());
    const { pin } = (await reset.json()) as { pin: string };
    const audits = await all<{ action: string; detail: string | null }>(
      kit.env.DB,
      "SELECT action, detail FROM audit_log WHERE target_id = ? AND action LIKE 'scan_staff.%'",
      [created.staff.id],
    );
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['scan_staff.create', 'scan_staff.pin_reset']),
    );
    for (const a of audits) {
      expect(JSON.parse(a.detail ?? '{}').practice).toBe(true);
      expect(a.detail ?? '').not.toContain(pin);
      expect(a.detail ?? '').not.toContain(created.pin);
      expect(a.detail ?? '').not.toContain('Secretname');
    }
  });

  it('discard deletes only the caller’s row', async () => {
    const a = await made(mine(), 'Mine');
    const b = await made(theirs(), 'Theirs');
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    const { authority } = await kit.serviceAuthority(ctx);
    const asTest = { ...authority, mode: 'test' as const };
    await discardPracticeStaff(ctx, asTest, kit.orgId, a.staff.id);
    expect(await present(a.staff.id, b.staff.id)).toEqual([b.staff.id]);
    await expect(discardPracticeStaff(ctx, asTest, kit.orgId, b.staff.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(await present(a.staff.id, b.staff.id)).toEqual([b.staff.id]);
  });

  it('the cron deletes only idle practice rows', async () => {
    const idle = await made(mine(), 'Idle');
    const fresh = await made(theirs(), 'Fresh');
    const real = await kit.create('Real Rae');
    await run(kit.env.DB, 'UPDATE scan_staff SET updated_at = ? WHERE id IN (?, ?)', [
      kit.clock.now() - PRACTICE_IDLE_MS - 1,
      idle.staff.id,
      real.staff.id,
    ]);
    await sweepPracticeStaff(createJobContext(kit.env, 'cron', { clock: kit.clock }));
    expect(await present(idle.staff.id, fresh.staff.id)).toEqual([fresh.staff.id]);
    const swept = await first<{ detail: string }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE target_id = ? AND action = 'scan_staff.practice_discard'",
      [idle.staff.id],
    );
    expect(JSON.parse(swept?.detail ?? '{}')).toEqual({ practice: true, idle: true });
    const left = await first<{ id: string }>(kit.env.DB, 'SELECT id FROM scan_staff WHERE id = ?', [
      real.staff.id,
    ]);
    expect(left?.id).toBe(real.staff.id);
  });

  it('deletes a learner who has a practice row and leaves Sam intact', async () => {
    const learner = (await makeUser(kit.f)).id;
    const own = { staff: { id: `own-${learner}` } };
    const sam = `sam-${learner}`;
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_by,created_at,updated_at)
       VALUES (?, ?, 'Practice Lou','door','x',1,1,?,1,1)`,
      [own.staff.id, kit.orgId, learner],
    );
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_at,updated_at)
       VALUES (?, ?, 'Sam Practice','manager','x',1,1,1,1)`,
      [sam, kit.orgId],
    );
    expect(await present(own.staff.id, sam)).toHaveLength(2);
    await run(kit.env.DB, 'DELETE FROM users WHERE id = ?', [learner]);
    expect(await present(own.staff.id, sam)).toEqual([sam]);
  });

  it("uses a practice row only on its creator's Test session; Sam works on both", async () => {
    const onSession = async (creator: string | null) => {
      const sc = await makeScanner(kit.f, { orgId: kit.orgId, mode: 'test' });
      const sessionId = `ses-${sc.id}`;
      await run(
        kit.env.DB,
        `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at,created_by)
         SELECT ?,org_id,mode,name,'active','{}',settings,time_zone,created_at,updated_at,? FROM scanners WHERE id=?`,
        [sessionId, creator, sc.id],
      );
      await run(
        kit.env.DB,
        `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
         SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
        [sessionId, sc.id],
      );
      return sc.id;
    };
    const a = (await made(mine(), 'Practice Ann')).staff.id;
    const b = (await made(theirs(), 'Practice Bo')).staff.id;
    const sam = `sam-${a}`;
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,practice,created_at,updated_at)
       VALUES (?, ?, 'Sam Practice','manager','x',1,1,1,1)`,
      [sam, kit.orgId],
    );
    const me = (
      await first<{ created_by: string }>(
        kit.env.DB,
        'SELECT created_by FROM scan_staff WHERE id = ?',
        [a],
      )
    )?.created_by as string;
    const usable = async (scannerId: string | null) =>
      (
        await all<{ id: string }>(
          kit.env.DB,
          `SELECT id FROM scan_staff st WHERE id IN (?, ?, ?) AND ${staffUsableSql(staffScope('test', scannerId), 'st')} ORDER BY id`,
          [a, b, sam, ...staffUsableParams(staffScope('test', scannerId))],
        )
      ).map((r) => r.id);
    const own = await onSession(me);
    const bs = await onSession(other);
    const bare = await onSession(null);
    expect(await usable(own)).toEqual([a, sam].sort());
    expect(await usable(bs)).toEqual([b, sam].sort());
    expect(await usable(bare)).toEqual([sam]);
    expect(await usable(null)).toEqual([sam]);
  });
});
