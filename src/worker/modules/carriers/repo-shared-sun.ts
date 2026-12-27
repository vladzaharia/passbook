import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import { unavailable } from './repo.ts';

type Purpose =
  | 'prepare_claim'
  | 'prove_claim'
  | 'activate_claim'
  | 'register_target'
  | 'stock'
  | 'assign'
  | 'link'
  | 'loss';

export function issuerGrant(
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
    set: { state: 'lost', lost_at: ctx.clock.now() },
    require: 'one',
    returning: ['id'],
  });
  await g.commit();
}
export async function registerIssuerTarget(
  ctx: ServiceContext,
  admin: SessionAuth,
  mediaId: string,
  issuerOrgId: string,
  target: { tagId: string; keysetId: string; keyVersion: number },
) {
  const id = ctx.ids.id();
  const g = issuerGrant(ctx, admin, 'register_target', mediaId, ['shared_sun_targets']);
  g.insertSelect(
    'shared_sun_targets',
    ['id', 'media_id', 'tag_id', 'issuer_org_id', 'keyset_id', 'key_version', 'registered_at'],
    [id, mediaId, target.tagId, issuerOrgId, target.keysetId, target.keyVersion, ctx.clock.now()],
  );
  await g.commit();
  return { id };
}
