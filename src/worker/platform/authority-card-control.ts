import type { CardControl, SharedCardControl } from '../../shared/contracts/carriers.ts';
import { AuthorityError } from './authority-error.ts';
import type { Binds } from './authority-principal.ts';
import type { ProfilePrincipal } from './authority-profile.ts';

export type SharedControlAuthority = Pick<SharedCardControl, 'operation' | 'bindingId'> & {
  relationshipGeneration: number;
};
export type CardControlAuthority = Pick<
  CardControl,
  'assignmentId' | 'bindingId' | 'generation' | 'preferenceRevision' | 'operation'
> & {
  relationshipGeneration: number;
};

const denied = () =>
  new AuthorityError('GRANT_BAD_PRINCIPAL', 'The card must belong to the current beneficiary.');

export function cardControlProof(p: ProfilePrincipal, b: Binds) {
  const identity = p.identity;
  const card = p.cardControl;
  if (!identity || !card) throw denied();
  if (!('assignmentId' in card))
    return `EXISTS (SELECT 1 FROM shared_sun_holder_links h
    WHERE h.org_id=pass.org_id AND h.mode=pass.mode AND h.pass_id=pass.id AND h.owner_generation=pass.owner_generation
      AND h.binding_id=${b.bind(card.bindingId)} AND h.user_id=${b.bind(p.userId)}
      AND h.profile_id=${b.bind(identity.profileId)} AND h.subject_id=${b.bind(identity.subjectId)}
      AND h.subject_link_id=${b.bind(identity.linkId)} AND h.relationship_id=${b.bind(identity.relationshipId)}
      AND h.relationship_generation=${b.bind(card.relationshipGeneration)})`;
  return `EXISTS (SELECT 1 FROM credential_bindings binding
    JOIN carrier_assignments assignment ON assignment.id=binding.assignment_id
      AND assignment.generation=binding.assignment_generation AND assignment.closed_at IS NULL
      AND assignment.kind='registered'
    JOIN carrier_handoffs handoff ON handoff.id=assignment.handoff_id
    JOIN profile_relationships r ON r.id=handoff.relationship_id AND r.relationship_generation=handoff.relationship_generation
      AND r.subject_id=binding.subject_id AND r.owner_generation=pass.owner_generation AND r.ended_at IS NULL
    JOIN subject_links link ON link.id=r.subject_link_id AND link.ended_at IS NULL
      AND link.test_person_id=assignment.test_person_id
    JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
    WHERE binding.org_id=pass.org_id AND binding.mode=pass.mode AND binding.pass_id=pass.id
      AND binding.owner_generation=pass.owner_generation AND binding.credential_generation=pass.credential_generation
      AND binding.state='active' AND binding.id=${b.bind(card.bindingId)}
      AND assignment.id=${b.bind(card.assignmentId)} AND assignment.generation=${b.bind(card.generation)}
      AND r.id=${b.bind(identity.relationshipId)} AND r.relationship_generation=${b.bind(card.relationshipGeneration)}
      AND r.subject_id=${b.bind(identity.subjectId)} AND link.id=${b.bind(identity.linkId)}
      AND link.test_person_id=${b.bind(identity.profileId)})`;
}

export function bindCardControl(
  p: ProfilePrincipal,
  row: Record<string, unknown>,
  verb: string | null,
  table: string,
) {
  const card = p.cardControl;
  if (
    !card ||
    verb ||
    row.pass_id !== p.passId ||
    row.profile_id !== p.identity?.profileId ||
    row.binding_id !== card.bindingId ||
    row.operation !== card.operation
  )
    throw denied();
  if (!('assignmentId' in card)) {
    if (table !== 'shared_sun_holder_actions') throw denied();
    return;
  }
  if (
    table !== 'carrier_holder_actions' ||
    row.assignment_id !== card.assignmentId ||
    row.generation !== card.generation ||
    row.expected_revision !== card.preferenceRevision ||
    row.replacement_id !== (p.carrier?.assignmentId ?? null)
  )
    throw denied();
}
