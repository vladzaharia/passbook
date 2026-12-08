import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { kitHarness } from './kit-test-fixtures.ts';

const PIECES = ['staff:sam', 'staff:fresh'];
const h = kitHarness('staff-and-pins', PIECES);
const { orgs, person, kit } = h;

async function addPractice(orgId: string, id: string, createdBy: string) {
  await run(
    h.k.env.DB,
    `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_by, created_at, updated_at, practice)
     VALUES (?, ?, ?, 'door', 'x', 1, ?, 1, 1, 1)`,
    [id, orgId, `Dana ${id}`, createdBy],
  );
}

async function setTourRun(userId: string, status: string, startedAt: number | null) {
  await run(
    h.k.env.DB,
    `INSERT OR REPLACE INTO user_tours (user_id, tour_id, status, step, version, updated_at, kind, chapter, started_at)
     VALUES (?, 'staff-and-pins', ?, 0, 1, 1, 'lesson', 0, ?)`,
    [userId, status, startedAt],
  );
}

const present = async (orgId: string) =>
  (
    await h.k.env.DB.prepare('SELECT id FROM scan_staff WHERE org_id = ? ORDER BY id')
      .bind(orgId)
      .all<{ id: string }>()
  ).results.map((r) => r.id);

describe('staff:fresh kit piece', () => {
  it('discards the caller own practice row so a replay adds it as new', async () => {
    const { org } = await orgs();
    const me = await person(org.id, 'org_admin');
    await addPractice(org.id, 'mine-1', me.userId);
    await kit(me, org.id);
    expect(await present(org.id)).not.toContain('mine-1');
    // A second start with nothing left to discard still succeeds.
    await expect(kit(me, org.id)).resolves.toBeTruthy();
  });

  it('keeps the row this run made on a resume', async () => {
    const { org } = await orgs();
    const me = await person(org.id, 'org_admin');
    await addPractice(org.id, 'mine-r', me.userId);
    await setTourRun(me.userId, 'started', 1);
    await kit(me, org.id);
    expect(await present(org.id)).toContain('mine-r');
  });

  it('deletes the earlier run row and its registry row on a restart', async () => {
    const { org } = await orgs();
    const me = await person(org.id, 'org_admin');
    await addPractice(org.id, 'mine-e', me.userId);
    await run(
      h.k.env.DB,
      `INSERT INTO rehearsal_practice (org_id, user_id, lesson_id, piece, entity_kind, entity_id, created_at)
       VALUES (?, ?, 'staff-and-pins', NULL, 'scan-staff', 'mine-e', 1)`,
      [org.id, me.userId],
    );
    await setTourRun(me.userId, 'started', 500);
    await kit(me, org.id);
    expect(await present(org.id)).not.toContain('mine-e');
    expect(await h.count('rehearsal_practice', org.id, "AND entity_id = 'mine-e'")).toBe(0);
    // After a finished run the next start also clears the row.
    await addPractice(org.id, 'mine-f', me.userId);
    await setTourRun(me.userId, 'done', 1);
    await kit(me, org.id);
    expect(await present(org.id)).not.toContain('mine-f');
  });

  it('keeps another learner row and Sam', async () => {
    const { org } = await orgs();
    const me = await person(org.id, 'org_admin');
    const other = await person(org.id, 'org_admin');
    await addPractice(org.id, 'theirs-1', other.userId);
    await addPractice(org.id, 'mine-2', me.userId);
    const made = await kit(me, org.id);
    const left = await present(org.id);
    expect(left).toContain('theirs-1');
    expect(left).toContain(made.pieces['staff:sam']?.id);
    expect(left).not.toContain('mine-2');
  });

  it('is refused on Live and deletes nothing', async () => {
    const { org } = await orgs();
    const me = await person(org.id, 'org_admin');
    await addPractice(org.id, 'mine-3', me.userId);
    const live = { ...me, mode: 'live' as const };
    await expect(kit(live, org.id, ['staff:fresh'])).rejects.toMatchObject({
      code: 'PRACTICE_TEST_ONLY',
    });
    const builder = await (await import('./registry.ts')).defaultRegistry.kit.staff?.();
    await expect(
      builder?.kitBuilder.build({ ctx: h.ctx(), auth: live, orgId: org.id }, 'staff:fresh'),
    ).rejects.toMatchObject({ code: 'PRACTICE_NOT_FOUND' });
    expect(await present(org.id)).toContain('mine-3');
  });
});
