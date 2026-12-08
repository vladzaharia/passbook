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
    const live = await person(org.id, 'org_admin', 'live');
    await run(h.k.env.DB, 'UPDATE scan_staff SET created_by = ? WHERE id = ?', [
      live.userId,
      'mine-3',
    ]);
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
