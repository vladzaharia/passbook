import type { StaffAccess } from '../../../shared/contracts/scan-staff-access.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { linkedSessionRows } from './repo-staff-join.ts';

/** The orgs this person is linked to as staff, each with its active scanning sessions. Nothing is written. */
export async function staffAccess(ctx: ServiceContext, userId: string): Promise<StaffAccess> {
  const orgs = new Map<string, StaffAccess['orgs'][number]>();
  for (const r of await linkedSessionRows(ctx.env.DB, userId)) {
    let org = orgs.get(r.org_id);
    if (!org) {
      org = { orgId: r.org_id, orgName: r.org_name, staffId: r.staff_id, sessions: [] };
      orgs.set(r.org_id, org);
    }
    if (r.session_id && r.session_name !== null && r.mode && r.time_zone)
      org.sessions.push({
        id: r.session_id,
        name: r.session_name,
        mode: r.mode,
        timeZone: r.time_zone,
      });
  }
  return { orgs: [...orgs.values()] };
}
