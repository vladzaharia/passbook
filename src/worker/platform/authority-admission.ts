import { AuthorityError } from './authority-error.ts';
import type { Binds } from './authority-principal.ts';
import type { ProfilePrincipal } from './authority-profile.ts';

const denied = () =>
  new AuthorityError('GRANT_BAD_PRINCIPAL', 'This participant cannot approve the entry.');

export function admissionBeneficiaryProof(p: ProfilePrincipal, b: Binds) {
  if (!p.admission) throw denied();
  return `EXISTS (SELECT 1 FROM profile_relationships r
    JOIN subject_links link ON link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
    JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
    JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
    WHERE r.org_id=pass.org_id AND r.mode=pass.mode AND r.pass_id=pass.id
      AND r.owner_generation=pass.owner_generation AND r.ended_at IS NULL
      AND r.id=${b.bind(p.admission.relationshipId)} AND r.relationship_generation=${b.bind(p.admission.generation)}
      AND person.user_id=${b.bind(p.userId)})`;
}

export function bindPreselection(
  p: ProfilePrincipal,
  table: string,
  named: Record<string, unknown>,
  verb: string | null,
) {
  if (
    (table !== 'admission_preselections' && table !== 'admission_guest_invites') ||
    (table === 'admission_guest_invites' && !!verb) ||
    !p.admission ||
    named.id !== p.admission.approvalId ||
    named.pass_id !== p.passId ||
    named.user_id !== p.userId ||
    named.relationship_id !== p.admission.relationshipId ||
    named.relationship_generation !== p.admission.generation ||
    (!verb && named.session_id_hash !== p.sessionIdHash)
  )
    throw denied();
}
