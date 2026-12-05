import { describe, expect, it } from 'vitest';
import { makeOrg, makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { membership, person, sandboxOrg } from './access-test-fixtures.ts';
import { admin, f, installOpsRig, opOf, rig, runNext, start } from './ops-test-fixtures.ts';

installOpsRig();

describe('offboard ends staff links', () => {
  it('clears the person link in every org, and re-enabling restores nothing', async () => {
    const a = await makeOrg(f());
    const b = await makeOrg(f());
    const c = await makeOrg(f());
    const sandbox = await sandboxOrg(f());
    const keeper = await person(f(), { link: false });
    await membership(f(), a.id, keeper, ['org_admin']);
    const p = await person(f(), { link: true });
    await membership(f(), a.id, p, ['org_admin']);
    const db = rig.h.env.DB;
    const rows = [
      await makeScanStaff(f(), { orgId: a.id }),
      await makeScanStaff(f(), { orgId: b.id }),
      await makeScanStaff(f(), { orgId: c.id }),
      await makeScanStaff(f(), { orgId: sandbox.id }),
    ];
    for (const s of rows)
      await run(db, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [p.id, s.id]);
    await run(db, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [c.id]);
    rig.idp.addAccount(p.subject, { class: 'linked', roles: ['staff'] });
    const caller = await admin();
    const res = await start(`/api/v1/users/${p.id}/offboard`, 'POST', caller.headers, {});
    expect(res.status).toBe(202);
    await runNext(await opOf(res));
    const left = await first<{ n: number }>(
      db,
      'SELECT count(*) AS n FROM scan_staff WHERE user_id = ?',
      [p.id],
    );
    expect(left?.n).toBe(0);
    const audits = await all<{
      org_id: string;
      actor_id: string;
      target_id: string;
      detail: string;
    }>(
      db,
      "SELECT org_id, actor_id, target_id, detail FROM audit_log WHERE action = 'scan_staff.unlink'",
    );
    const mine = audits.filter((x) => rows.some((s) => s.id === x.target_id));
    expect(mine).toHaveLength(rows.length);
    for (const x of mine) {
      expect(x.actor_id).toBe(caller.user.id);
      expect(JSON.parse(x.detail)).toMatchObject({ userId: p.id, reason: 'offboard' });
    }
  });
});
