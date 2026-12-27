import type {
  BeneficiaryCardPasses,
  CardControl,
  HolderCard,
  HolderCards,
  SharedCardControl,
} from '../../../shared/contracts/carriers.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import type { CardControlAuthority } from '../../platform/authority-card-control.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { all, first } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import { issuedConditions } from '../people/repo-conditions.ts';
import { commitCustody } from './repo-assignment.ts';
import { writeControl } from './repo-holder-command.ts';

const missing = () => new NotFoundError('Card unavailable.', 'CARRIER_UNAVAILABLE');

interface Holder {
  orgId: string;
  ownerGeneration: number;
  owner: number;
  profileId: string | null;
  relationshipId: string | null;
  relationshipGeneration: number | null;
  subjectId: string | null;
  linkId: string | null;
  preferenceRevision: number;
  canClaim: number;
}

async function holder(ctx: ServiceContext, session: SessionAuth, passId: string, write: boolean) {
  const guard = personalSessionGuard(session, ctx.clock.now(), write);
  const row = await first<Holder>(
    ctx.env.DB,
    `SELECT p.org_id AS orgId,p.owner_generation AS ownerGeneration,
    p.owner_user_id=? AS owner,person.id AS profileId,r.id AS relationshipId,r.relationship_generation AS relationshipGeneration,
    r.subject_id AS subjectId,r.subject_link_id AS linkId,coalesce(pref.revision,0) AS preferenceRevision,
    NOT EXISTS(SELECT 1 FROM profile_relationships active WHERE active.pass_id=p.id AND active.beneficiary_slot='self' AND active.ended_at IS NULL) AS canClaim
    FROM passes p JOIN orgs org ON org.id=p.org_id AND org.status='active'
    LEFT JOIN test_people person ON person.org_id=p.org_id AND person.mode=p.mode AND person.user_id=? AND person.status='active'
    LEFT JOIN person_card_preferences pref ON pref.org_id=p.org_id AND pref.mode=p.mode AND pref.profile_id=person.id
    LEFT JOIN subject_links link ON link.test_person_id=person.id AND link.ended_at IS NULL
    LEFT JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
    LEFT JOIN profile_relationships r ON r.pass_id=p.id AND r.subject_id=subject.id AND r.subject_link_id=link.id
      AND r.owner_generation=p.owner_generation AND r.ended_at IS NULL
    WHERE p.id=? AND p.mode='test' AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
      AND p.test_data_quarantined=0 AND (p.owner_user_id=? OR r.id IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
      AND ${guard.sql} ORDER BY r.beneficiary_slot='self' DESC LIMIT 1`,
    [session.userId, session.userId, passId, session.userId, ...guard.params],
  );
  if (!row) throw missing();
  return row;
}

export async function beneficiaryPasses(ctx: ServiceContext, session: SessionAuth) {
  const guard = personalSessionGuard(session, ctx.clock.now(), false);
  return all<BeneficiaryCardPasses[number]>(
    ctx.env.DB,
    `SELECT DISTINCT p.id AS passId,template.name,org.name AS organization
    FROM profile_relationships r JOIN passes p ON p.id=r.pass_id AND p.org_id=r.org_id AND p.mode=r.mode
      AND p.owner_generation=r.owner_generation
    JOIN templates template ON template.id=p.template_id AND template.status<>'deleted'
    JOIN orgs org ON org.id=p.org_id AND org.status='active'
    JOIN subject_links link ON link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
    JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
    JOIN credential_subjects subject ON subject.id=r.subject_id AND subject.status='active'
    WHERE person.user_id=? AND p.owner_user_id<>? AND p.mode='test' AND r.ended_at IS NULL
      AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
      AND ${guard.sql} ORDER BY org.name,template.name,p.id`,
    [session.userId, session.userId, ...guard.params],
  );
}

export async function listHolderCards(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
): Promise<HolderCards> {
  const h = await holder(ctx, session, passId, false);
  const guard = personalSessionGuard(session, ctx.clock.now(), false);
  const cards = h.relationshipId
    ? await all<Omit<HolderCard, 'preferred'> & { preferred: number }>(
        ctx.env.DB,
        `SELECT a.id AS assignmentId,b.id AS bindingId,a.generation AS generation,
      t.id AS tagId,t.label,t.hint,c.profile,a.starts_at AS assignedAt,
      coalesce(pref.assignment_id=a.id AND pref.assignment_generation=a.generation,0) AS preferred
    FROM credential_bindings b JOIN carrier_assignments a ON a.id=b.assignment_id AND a.generation=b.assignment_generation
    JOIN carriers c ON c.id=a.carrier_id AND c.generation=a.generation AND c.custody_state='assigned'
    JOIN carrier_environments e ON e.id=b.credential_id AND e.state='commissioned'
    JOIN nfc_tags t ON t.id=e.tag_id AND t.status='active' AND t.lost_at IS NULL
    JOIN passes p ON p.id=b.pass_id AND p.owner_generation=b.owner_generation AND p.credential_generation=b.credential_generation
    JOIN profile_relationships r ON r.pass_id=p.id AND r.subject_id=b.subject_id AND r.ended_at IS NULL
      AND r.owner_generation=p.owner_generation
    JOIN subject_links link ON link.id=r.subject_link_id AND link.ended_at IS NULL AND link.test_person_id=a.test_person_id
    JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
    JOIN credential_subjects subject ON subject.id=r.subject_id AND subject.status='active'
    LEFT JOIN person_card_preferences pref ON pref.profile_id=person.id
    WHERE b.org_id=? AND b.mode='test' AND b.pass_id=? AND b.state='active' AND a.kind='registered'
      AND a.closed_at IS NULL AND person.user_id=? AND p.status='active' AND p.deleted_at IS NULL
      AND p.removed_at IS NULL AND p.test_data_quarantined=0 AND p.owner_generation=?
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
      AND ${guard.sql}
    ORDER BY preferred DESC,a.starts_at DESC,a.id DESC`,
        [h.orgId, passId, session.userId, h.ownerGeneration, ...guard.params],
      )
    : [];
  const shared = h.relationshipId
    ? await first<{ bindingId: string; linkedAt: number; usable: number }>(
        ctx.env.DB,
        `SELECT h.binding_id AS bindingId,h.created_at AS linkedAt,
        EXISTS(SELECT 1 FROM shared_sun_active_handles a WHERE a.handle_id=h.binding_id) AS usable
      FROM shared_sun_holder_links h WHERE h.org_id=? AND h.mode='test' AND h.pass_id=?
        AND h.relationship_id=? AND h.owner_generation=? AND h.user_id=? AND ${guard.sql}`,
        [h.orgId, passId, h.relationshipId, h.ownerGeneration, session.userId, ...guard.params],
      )
    : null;
  return {
    ...(shared ? { sharedCard: { ...shared, usable: !!shared.usable } } : {}),
    ...(h.owner && h.canClaim ? await issuedConditions(ctx, passId, h.ownerGeneration) : {}),
    ownerGeneration: h.ownerGeneration,
    beneficiary: !!h.relationshipId,
    canClaim: !!h.owner && !!h.canClaim,
    canInvite: !!h.owner,
    preferenceRevision: h.preferenceRevision,
    cards: cards.map((c) => ({ ...c, preferred: !!c.preferred })),
  };
}

export async function holderControl(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: CardControl,
) {
  const h = await holder(ctx, session, passId, true);
  if (!h.profileId || !h.relationshipId || !h.subjectId || !h.linkId || !h.relationshipGeneration)
    throw missing();
  if (h.preferenceRevision !== input.preferenceRevision)
    throw new ConflictError('Refresh your cards.');
  const control: CardControlAuthority = {
    operation: input.operation,
    bindingId: input.bindingId,
    assignmentId: input.assignmentId,
    generation: input.generation,
    preferenceRevision: input.preferenceRevision,
    relationshipGeneration: h.relationshipGeneration,
  };
  const identity = {
    profileId: h.profileId,
    relationshipId: h.relationshipId,
    subjectId: h.subjectId,
    linkId: h.linkId,
  };
  return { control, identity, orgId: h.orgId, ownerGeneration: h.ownerGeneration };
}

export async function changeCard(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  details: Awaited<ReturnType<typeof holderControl>>,
) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, true);
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.control',
    target: passId,
    tables: ['carrier_holder_actions'],
    principal: {
      kind: 'profile',
      mode: 'test',
      orgId: details.orgId,
      userId: session.userId,
      sessionIdHash: session.sessionId,
      passId,
      ownerGeneration: details.ownerGeneration,
      identity: details.identity,
      cardControl: details.control,
    },
    checks: [rawCheck('actor', guard.sql, guard.params)],
  });
  writeControl(g, ctx, passId, details.identity.profileId, details.control, now, null);
  await commitCustody(g);
}
export async function changeSharedCard(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  input: SharedCardControl,
) {
  const h = await holder(ctx, session, passId, true);
  if (!h.profileId || !h.relationshipId || !h.subjectId || !h.linkId || !h.relationshipGeneration)
    throw missing();
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, true);
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.shared_control',
    target: passId,
    tables: ['shared_sun_holder_actions'],
    principal: {
      kind: 'profile',
      mode: 'test',
      orgId: h.orgId,
      userId: session.userId,
      sessionIdHash: session.sessionId,
      passId,
      ownerGeneration: h.ownerGeneration,
      identity: {
        profileId: h.profileId,
        subjectId: h.subjectId,
        linkId: h.linkId,
        relationshipId: h.relationshipId,
      },
      cardControl: {
        bindingId: input.bindingId,
        operation: input.operation,
        relationshipGeneration: h.relationshipGeneration,
      },
    },
    checks: [rawCheck('actor', guard.sql, guard.params)],
  });
  g.insertSelect(
    'shared_sun_holder_actions',
    ['id', 'profile_id', 'pass_id', 'binding_id', 'operation', 'created_at'],
    [ctx.ids.id(), h.profileId, passId, input.bindingId, input.operation, now],
  );
  await commitCustody(g);
}
