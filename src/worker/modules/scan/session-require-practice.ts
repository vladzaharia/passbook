import type { RequirePractice } from '../../../shared/contracts/scan-practice.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { adminActorOf, adminGrant, audited } from './repo-admin-grant.ts';
import { requirePracticeOf } from './repo-practice-sam.ts';
import { loadScanningSession } from './scanning-sessions.ts';

/** Require practice applies to a Live session's staff devices; the mirror and the kit are always open. */
export async function setSessionRequirePractice(
  ctx: ServiceContext,
  userId: string,
  id: string,
  authority: TenantPassWrite,
  value: RequirePractice,
): Promise<{ requirePractice: RequirePractice }> {
  const row = await loadScanningSession(ctx, id, authority.mode, authority.orgId);
  if (row.mode !== 'live')
    throw new ConflictError('Practice is required on Live sessions only.', 'SCANNING_SESSION_TEST');
  const before = (await requirePracticeOf(ctx.env.DB, row.org_id, id))?.require_practice;
  if (before === value) return { requirePractice: value };
  const g = adminGrant(
    ctx,
    'org_mode.scan.session.update',
    userId,
    authority,
    row.org_id,
    [rowIs('scanning_sessions', id, { archived_at: null }, 'stale')],
    {
      stale: 'SCANNING_SESSION_CHANGED',
      config: 'SCANNING_SESSION_CHANGED',
      lineage: 'SCANNING_SESSION_CHANGED',
    },
    id,
  );
  g.update('scanning_sessions', {
    set: { require_practice: value, updated_at: ctx.clock.now() },
    where: { id },
    require: 'one',
  });
  g.add(
    audited(g, ctx, {
      orgId: row.org_id,
      ...adminActorOf(authority, userId),
      action: 'scanning.session_require_practice',
      targetType: 'scanning_session',
      targetId: id,
      detail: { from: before ?? null, to: value },
    }),
  );
  await g.commit();
  return { requirePractice: value };
}
