import type { RecordAssignment } from '../../../shared/contracts/record-assignments.ts';
import { batch, stmt } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { eligibleCarrierSql } from '../carriers/repo-eligibility.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { tenantPassAuthorityParams, tenantPassAuthoritySql } from '../passes/repo-authority.ts';

const MAX_ASSIGNMENTS = 128;

export async function listAssignments(
  ctx: ServiceContext,
  admin: TenantPassWrite,
  authority: TenantPassWrite,
  passId: string,
) {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const params = [
    ...tenantPassAuthorityParams(authority, now),
    ...tenantPassAuthorityParams(admin, now),
  ];
  const [pass, assignments] = await batch(db, [
    stmt(
      db,
      `SELECT p.id FROM passes p WHERE p.id=? AND p.mode='test' AND p.status='active'
      AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
      AND ${tenantPassAuthoritySql(authority, 'p')} AND ${tenantPassAuthoritySql(admin, 'p')}`,
      [passId, ...params],
    ),
    stmt(
      db,
      `SELECT b.org_id AS orgId,b.pass_id AS passId,p.template_id AS templateId,
      b.id AS bindingId,b.assignment_id AS assignmentId,b.assignment_generation AS assignmentGeneration,
      b.credential_id AS credentialId,b.owner_generation AS ownerGeneration,
      b.credential_generation AS credentialGeneration,t.hint AS hint
      ${eligibleCarrierSql}
      AND b.pass_id=? AND b.mode='test' AND c.profile='basic'
      AND c.org_id=b.org_id AND c.mode=b.mode AND c.id=b.carrier_id
      AND assignment.org_id=b.org_id AND assignment.mode=b.mode AND assignment.carrier_id=b.carrier_id
      AND e.org_id=b.org_id AND e.mode=b.mode AND e.carrier_id=b.carrier_id
      AND p.org_id=b.org_id AND p.mode=b.mode AND ${tenantPassAuthoritySql(authority, 'p')} AND ${tenantPassAuthoritySql(admin, 'p')}
      ORDER BY b.id LIMIT ?`,
      [now, now, passId, ...params, MAX_ASSIGNMENTS + 1],
    ),
  ]);
  if (!pass?.results.length) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  const items = (assignments?.results ?? []) as unknown as RecordAssignment[];
  if (items.length > MAX_ASSIGNMENTS)
    throw new ConflictError('Too many assignments.', 'RECORD_ASSIGNMENTS_LIMIT');
  return items;
}
