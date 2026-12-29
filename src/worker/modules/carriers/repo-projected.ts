import { grant } from '../../platform/authority.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import {
  capabilityChecks,
  tenantPassAuthorityParams,
  tenantPassAuthoritySql,
  tenantPrincipal,
} from '../passes/repo-authority.ts';
import { unavailable } from './repo.ts';

export async function unlinkMedia(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  handleDigest: string,
) {
  const found = await first<{ id: string }>(
    ctx.env.DB,
    'SELECT id FROM shared_sun_handles WHERE org_id = ? AND mode = ? AND handle_digest = ? AND ended_at IS NULL',
    [authority.orgId, authority.mode, handleDigest],
  );
  if (!found) throw unavailable();
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.unlink',
    principal: tenantPrincipal(authority),
    target: found.id,
    tables: ['shared_sun_handles'],
    checks: capabilityChecks(authority),
  });
  g.update('shared_sun_handles', {
    where: { id: found.id, handle_digest: handleDigest, ended_at: null },
    set: { ended_at: ctx.clock.now() },
    require: 'one',
    returning: ['id'],
  });
  await g.commit();
}

// Keep the issuer side of this join private. The tenant receives only its local pass and subject.
export function projectedHandle(ctx: ServiceContext, authority: TenantPassWrite, digest: string) {
  return first<{ passId: string; subjectId: string }>(
    ctx.env.DB,
    `SELECT h.pass_id AS passId, h.subject_id AS subjectId
    FROM shared_sun_handles h JOIN shared_sun_components c ON c.handle_id = h.id
    JOIN shared_sun_assignments a ON a.id = c.assignment_id
    JOIN shared_sun_media m ON m.id = a.media_id AND m.state = 'assigned'
    JOIN profile_relationships r ON r.id = h.relationship_id AND r.relationship_generation = h.relationship_generation
      AND r.ended_at IS NULL AND r.subject_id = h.subject_id
    JOIN subject_links l ON l.id = r.subject_link_id AND l.ended_at IS NULL
    JOIN credential_subjects s ON s.id = l.subject_id AND s.status = 'active'
    JOIN test_people person ON person.id = l.test_person_id AND person.user_id = a.user_id AND person.status = 'active'
    JOIN users u ON u.id = a.user_id AND u.status = 'active'
    JOIN passes p ON p.id = h.pass_id AND p.owner_generation = h.owner_generation
      AND p.credential_generation = h.credential_generation
    JOIN orgs o ON o.id = p.org_id AND o.status = 'active'
    WHERE h.org_id = ? AND h.mode = ? AND h.handle_digest = ? AND h.ended_at IS NULL
      AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')
      AND ${tenantPassAuthoritySql(authority, 'p')}`,
    [
      authority.orgId,
      authority.mode,
      digest,
      ...tenantPassAuthorityParams(authority, ctx.clock.now()),
    ],
  );
}
