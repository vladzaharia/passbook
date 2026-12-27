import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import {
  capabilityChecks,
  tenantPassAuthorityParams,
  tenantPassAuthoritySql,
  tenantPrincipal,
} from '../passes/repo-authority.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import { unavailable } from './repo.ts';

type Purpose = 'stock' | 'assign' | 'link' | 'loss';

function issuerGrant(
  ctx: ServiceContext,
  admin: SessionAuth,
  operation: Purpose,
  target: string,
  tables: string[],
  holder?: SessionAuth,
) {
  const checks = [admin, ...(holder ? [holder] : [])].map((session) => {
    const guard = personalSessionGuard(session, ctx.clock.now(), true);
    return rawCheck('actor', guard.sql, guard.params);
  });
  return grant(ctx, {
    principal: { kind: 'platform', userId: admin.userId, sessionIdHash: admin.sessionId },
    purpose: `platform.carrier.${operation}`,
    tables,
    target,
    checks,
  });
}

export async function addMedia(
  ctx: ServiceContext,
  admin: SessionAuth,
  input: { issuer: string; slug: string; digest: string },
) {
  const mediaId = ctx.ids.id();
  const g = issuerGrant(ctx, admin, 'stock', mediaId, ['shared_sun_media']);
  g.insertSelect(
    'shared_sun_media',
    ['id', 'issuer_ref', 'mode', 'environment_id', 'target_digest', 'slug', 'created_at'],
    [mediaId, input.issuer, 'test', ctx.ids.id(), input.digest, input.slug, ctx.clock.now()],
  );
  await g.commit();
  return { mediaId };
}

export async function assignMedia(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  mediaId: string,
) {
  const assignmentId = ctx.ids.id();
  const g = issuerGrant(ctx, admin, 'assign', mediaId, ['shared_sun_assignments'], holder);
  g.insertSelect(
    'shared_sun_assignments',
    ['id', 'media_id', 'user_id', 'generation', 'issued_at'],
    [assignmentId, mediaId, holder.userId, 1, ctx.clock.now()],
  );
  await g.commit();
  return { assignmentId };
}

interface LinkTarget {
  orgId: string;
  passId: string;
  relationshipId: string;
  relationshipGeneration: number;
  subjectId: string;
  ownerGeneration: number;
  credentialGeneration: number;
}

async function linkTarget(
  ctx: ServiceContext,
  holder: SessionAuth,
  assignmentId: string,
  relationshipId: string,
) {
  const guard = personalSessionGuard(holder, ctx.clock.now(), true);
  const row = await first<LinkTarget>(
    ctx.env.DB,
    `SELECT p.org_id AS orgId, p.id AS passId,
      r.id AS relationshipId, r.relationship_generation AS relationshipGeneration, r.subject_id AS subjectId,
      p.owner_generation AS ownerGeneration, p.credential_generation AS credentialGeneration
    FROM shared_sun_assignments a JOIN shared_sun_media m ON m.id = a.media_id
    JOIN profile_relationships r ON r.id = ? AND r.mode = 'test' AND r.ended_at IS NULL
    JOIN passes p ON p.id = r.pass_id AND p.owner_generation = r.owner_generation
    JOIN subject_links l ON l.id = r.subject_link_id AND l.ended_at IS NULL
    JOIN test_people person ON person.id = l.test_person_id AND person.status = 'active'
    JOIN orgs o ON o.id = p.org_id AND o.status = 'active'
    WHERE a.id = ? AND m.state = 'assigned' AND a.user_id = ? AND person.user_id = a.user_id AND ${guard.sql}`,
    [relationshipId, assignmentId, holder.userId, ...guard.params],
  );
  if (!row) throw unavailable();
  return row;
}

export async function linkMedia(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  assignmentId: string,
  relationshipId: string,
  handleDigest: string,
) {
  const target = await linkTarget(ctx, holder, assignmentId, relationshipId);
  const handleId = ctx.ids.id();
  const g = issuerGrant(
    ctx,
    admin,
    'link',
    assignmentId,
    ['shared_sun_handles', 'shared_sun_components'],
    holder,
  );
  g.insertSelect(
    'shared_sun_handles',
    [
      'id',
      'org_id',
      'mode',
      'pass_id',
      'relationship_id',
      'relationship_generation',
      'subject_id',
      'owner_generation',
      'credential_generation',
      'handle_digest',
      'created_at',
    ],
    [
      handleId,
      target.orgId,
      'test',
      target.passId,
      relationshipId,
      target.relationshipGeneration,
      target.subjectId,
      target.ownerGeneration,
      target.credentialGeneration,
      handleDigest,
      ctx.clock.now(),
    ],
  );
  g.insertSelect(
    'shared_sun_components',
    ['id', 'assignment_id', 'handle_id'],
    [ctx.ids.id(), assignmentId, handleId],
  );
  await g.commit();
}

export async function markLost(ctx: ServiceContext, admin: SessionAuth, mediaId: string) {
  const g = issuerGrant(ctx, admin, 'loss', mediaId, ['shared_sun_media']);
  g.update('shared_sun_media', {
    where: { id: mediaId },
    set: { state: 'lost' },
    require: 'one',
    returning: ['id'],
  });
  await g.commit();
}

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
