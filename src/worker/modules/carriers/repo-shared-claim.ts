import type { SessionAuth } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { unavailable } from './repo.ts';
import { issuerGrant } from './repo-shared-sun.ts';

interface Target {
  org_id: string;
  pass_id: string;
  target_id: string;
  relationship_id: string;
  relationship_generation: number;
  owner_generation: number;
  credential_generation: number;
  subject_id: string;
  tag_ref: string;
  slug: string;
  keyset_id: string;
  key_version: number;
  issuer_org_id: string;
}

export interface Claim extends Target {
  id: string;
  media_id: string;
  holder_id: string;
  holder_session: string;
  issuer_id: string;
  reader_id: string;
  reader_generation: number;
  state: 'pending' | 'proved' | 'activated';
  handoff_digest: string;
  expires_at: number;
  evidence_digest: string | null;
  assignment_id: string | null;
  handle_id: string | null;
}

export const claimTarget = (db: D1Database, media: string, relationship: string, holder: string) =>
  first<Target>(
    db,
    `SELECT p.org_id,p.id AS pass_id,t.id AS target_id,r.id AS relationship_id,
    r.relationship_generation,r.subject_id,p.owner_generation,p.credential_generation,
    m.target_digest AS tag_ref,m.slug,t.keyset_id,t.key_version,t.issuer_org_id
    FROM shared_sun_targets t JOIN shared_sun_media m ON m.id=t.media_id
    JOIN profile_relationships r ON r.id=? AND r.mode='test' AND r.ended_at IS NULL
    JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL
    JOIN test_people person ON person.id=l.test_person_id AND person.status='active'
    JOIN passes p ON p.id=r.pass_id AND p.owner_generation=r.owner_generation
    WHERE t.media_id=? AND m.state='stock' AND person.user_id=?`,
    [relationship, media, holder],
  );

export const storedClaim = (
  db: D1Database,
  hash: string,
  holder: string,
  session: string,
  pass: string,
) =>
  first<Claim>(
    db,
    `SELECT c.*,m.slug,m.target_digest AS tag_ref,t.keyset_id,t.key_version,t.issuer_org_id
    FROM shared_sun_claims c JOIN shared_sun_media m ON m.id=c.media_id
    JOIN shared_sun_targets t ON t.id=c.target_id AND t.media_id=c.media_id
    WHERE c.handoff_digest=? AND c.holder_id=? AND c.holder_session=? AND c.pass_id=?`,
    [hash, holder, session, pass],
  );

export async function prepareClaim(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  mediaId: string,
  target: Target,
  id: string,
  digest: string,
  readerId: string,
  readerGeneration: number,
  expiresAt: number,
) {
  const g = issuerGrant(ctx, admin, 'prepare_claim', mediaId, ['shared_sun_claims'], holder);
  g.insertSelect(
    'shared_sun_claims',
    [
      'id',
      'media_id',
      'target_id',
      'issuer_id',
      'holder_id',
      'holder_session',
      'org_id',
      'mode',
      'pass_id',
      'relationship_id',
      'relationship_generation',
      'subject_id',
      'owner_generation',
      'credential_generation',
      'reader_id',
      'reader_generation',
      'handoff_digest',
      'created_at',
      'expires_at',
      'state',
    ],
    [
      id,
      mediaId,
      target.target_id,
      admin.userId,
      holder.userId,
      holder.sessionId,
      target.org_id,
      'test',
      target.pass_id,
      target.relationship_id,
      target.relationship_generation,
      target.subject_id,
      target.owner_generation,
      target.credential_generation,
      readerId,
      readerGeneration,
      digest,
      ctx.clock.now(),
      expiresAt,
      'pending',
    ],
  );
  await g.commit();
}

export async function prove(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  claim: Claim,
  counter: number,
  digest: string,
) {
  const g = issuerGrant(ctx, admin, 'prove_claim', claim.media_id, ['shared_sun_claims'], holder);
  g.update('shared_sun_claims', {
    where: { id: claim.id, state: 'pending' },
    set: { state: 'proved', counter, evidence_digest: digest, proved_at: ctx.clock.now() },
    require: 'one',
  });
  await g.commit();
}

export async function activate(
  ctx: ServiceContext,
  admin: SessionAuth,
  holder: SessionAuth,
  claim: Claim,
  digest: string,
) {
  const g = issuerGrant(
    ctx,
    admin,
    'activate_claim',
    claim.media_id,
    ['shared_sun_claims', 'shared_sun_assignments', 'shared_sun_handles', 'shared_sun_components'],
    holder,
  );
  const now = ctx.clock.now();
  const assignmentId = ctx.ids.id();
  const handleId = ctx.ids.id();
  g.update('shared_sun_claims', {
    where: { id: claim.id, state: 'proved', evidence_digest: digest },
    set: { state: 'activated', assignment_id: assignmentId, handle_id: handleId },
    require: 'one',
  });
  g.insertSelect(
    'shared_sun_assignments',
    ['id', 'media_id', 'user_id', 'generation', 'issued_at'],
    [assignmentId, claim.media_id, holder.userId, 1, now],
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
      claim.org_id,
      'test',
      claim.pass_id,
      claim.relationship_id,
      claim.relationship_generation,
      claim.subject_id,
      claim.owner_generation,
      claim.credential_generation,
      await sha256Hex(ctx.ids.token()),
      now,
    ],
  );
  g.insertSelect(
    'shared_sun_components',
    ['id', 'assignment_id', 'handle_id'],
    [ctx.ids.id(), assignmentId, handleId],
  );
  await g.commit();
  return { assignmentId, bindingId: handleId, generation: 1 };
}

export async function completed(ctx: ServiceContext, claim: Claim) {
  const exact = await first<{ id: string }>(
    ctx.env.DB,
    `SELECT h.handle_id AS id FROM shared_sun_active_handles h JOIN shared_sun_components c ON c.handle_id=h.handle_id
      WHERE h.org_id=? AND h.mode='test' AND h.pass_id=? AND h.target_id=? AND h.handle_id=? AND c.assignment_id=?`,
    [claim.org_id, claim.pass_id, claim.target_id, claim.handle_id, claim.assignment_id],
  );
  if (!exact || !claim.assignment_id || !claim.handle_id) throw unavailable();
  return { assignmentId: claim.assignment_id, bindingId: claim.handle_id, generation: 1 };
}
