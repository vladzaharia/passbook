import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { clearLinksOfUser } from '../scan/repo-staff-link.ts';
import {
  clearMarks,
  db,
  marked,
  person,
  sandboxOrg,
  standardOrg,
  world,
} from './access-test-fixtures.ts';
import { staffLinkOrgs } from './repo-sources.ts';

const f = await world();
const setup = async () => {
  const org = await standardOrg(f);
  const a = await person(f);
  const b = await person(f);
  const s = await makeScanStaff(f, { orgId: org.id });
  const subjects = [a.subject, b.subject];
  await clearMarks(subjects);
  return { org, a, b, s, subjects };
};
const setUser = (id: string, userId: string | null) =>
  run(db(), 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [userId, id]);

describe('staff link marks the IdP dirty', () => {
  it('marks the person on link and unlink', async () => {
    const { a, b, s, subjects } = await setup();
    await setUser(s.id, a.id);
    expect(await marked(subjects)).toEqual([a.subject]);
    await clearMarks(subjects);
    await setUser(s.id, null);
    expect(await marked(subjects)).toEqual([a.subject]);
    await clearMarks(subjects);
    await setUser(s.id, a.id);
    await clearMarks(subjects);
    await setUser(s.id, b.id);
    expect(await marked(subjects)).toEqual([a.subject, b.subject].sort());
  });

  it('marks the person on disable and on delete, not on an unrelated change', async () => {
    const { a, s, subjects } = await setup();
    await setUser(s.id, a.id);
    await clearMarks(subjects);
    await run(db(), 'UPDATE scan_staff SET name = ? WHERE id = ?', ['x', s.id]);
    expect(await marked(subjects)).toEqual([]);
    await run(db(), 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [f.clock.now(), s.id]);
    expect(await marked(subjects)).toEqual([a.subject]);
    await clearMarks(subjects);
    await run(db(), 'DELETE FROM scan_staff WHERE id = ?', [s.id]);
    expect(await marked(subjects)).toEqual([a.subject]);
  });

  it('marks linked people when the org status changes', async () => {
    const { org, a, s, subjects } = await setup();
    await setUser(s.id, a.id);
    await clearMarks(subjects);
    await run(db(), 'UPDATE orgs SET status = ? WHERE id = ?', ['suspended', org.id]);
    expect(await marked(subjects)).toEqual([a.subject]);
  });

  it('ignores a sandbox org and clears every link of an offboarded person', async () => {
    const { org, a, s, subjects } = await setup();
    const sandbox = await sandboxOrg(f);
    const t = await makeScanStaff(f, { orgId: sandbox.id });
    await setUser(s.id, a.id);
    await setUser(t.id, a.id);
    expect(await staffLinkOrgs(db(), a.id)).toEqual([org.id]);
    await clearMarks(subjects);
    await clearLinksOfUser(createServiceContext(env, { clock: f.clock }), a.id, a.id);
    const audits = await all<{ action: string; detail: string }>(
      db(),
      "SELECT action, detail FROM audit_log WHERE action = 'scan_staff.unlink' AND target_id IN (?, ?)",
      [s.id, t.id],
    );
    expect(audits).toHaveLength(2);
    expect(JSON.parse(audits[0]?.detail ?? '{}').reason).toBe('offboard');
    expect(await marked(subjects)).toEqual([a.subject]);
    expect(await staffLinkOrgs(db(), a.id)).toEqual([]);
  });
});
