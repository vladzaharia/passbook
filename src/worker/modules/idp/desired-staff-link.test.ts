import { describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { db, person, personalOrg, sandboxOrg, standardOrg, world } from './access-test-fixtures.ts';
import { desiredState, targetKeys } from './desired.ts';

const f = await world();
const now = f.clock.now();
const wants = async (subject: string) => {
  const d = await desiredState(db(), subject, now);
  return { d, targets: targetKeys(d) };
};
const linked = async (orgId: string, userId: string, disabled = false) => {
  const s = await makeScanStaff(f, { orgId, disabled });
  await run(db(), 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [userId, s.id]);
  return s.id;
};

describe('desired state: staff link', () => {
  it('adds staff for a live link, with the org as its reason, and drops it on unlink', async () => {
    const org = await standardOrg(f);
    const p = await person(f);
    expect((await wants(p.subject)).targets).toEqual([]);
    const id = await linked(org.id, p.id);
    const { d, targets } = await wants(p.subject);
    expect(targets).toEqual(['staff']);
    expect(d.targets.get('staff')).toEqual([{ kind: 'staff_link', orgId: org.id }]);
    await run(db(), 'UPDATE scan_staff SET user_id = NULL WHERE id = ?', [id]);
    expect((await wants(p.subject)).targets).toEqual([]);
  });

  it('never produces staff for a revoked row', async () => {
    const org = await standardOrg(f);
    const p = await person(f);
    await linked(org.id, p.id, true);
    expect((await wants(p.subject)).targets).toEqual([]);
    const live = await linked(org.id, p.id);
    expect((await wants(p.subject)).targets).toEqual(['staff']);
    await run(db(), 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [now, live]);
    expect((await wants(p.subject)).targets).toEqual([]);
  });

  it('follows the org: suspended keeps it, deleted and personal orgs give none', async () => {
    const org = await standardOrg(f);
    const p = await person(f);
    await linked(org.id, p.id);
    await run(db(), 'UPDATE orgs SET status = ? WHERE id = ?', ['suspended', org.id]);
    expect((await wants(p.subject)).targets).toEqual(['staff']);
    await run(db(), 'UPDATE orgs SET status = ? WHERE id = ?', ['deleted', org.id]);
    expect((await wants(p.subject)).targets).toEqual([]);
    const q = await person(f);
    await linked(await personalOrg(f, q), q.id);
    expect((await wants(q.subject)).targets).not.toContain('staff');
    const r = await person(f);
    await linked((await sandboxOrg(f)).id, r.id);
    expect((await wants(r.subject)).targets).not.toContain('staff');
  });

  it('keeps one reason per org', async () => {
    const a = await standardOrg(f);
    const b = await standardOrg(f);
    const p = await person(f);
    await linked(a.id, p.id);
    await linked(b.id, p.id);
    expect((await wants(p.subject)).d.targets.get('staff')).toHaveLength(2);
  });
});
