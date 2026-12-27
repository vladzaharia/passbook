import { AuthorityError } from './authority-error.ts';
import type { Binds } from './authority-principal.ts';
import type { ProfilePrincipal } from './authority-profile.ts';

export function relationshipProof(p: ProfilePrincipal, b: Binds): string {
  const rel = p.existingRelationship;
  if (!rel)
    throw new AuthorityError(
      'GRANT_BAD_PRINCIPAL',
      'The personal grant must match its pass and purpose.',
    );
  const table = p.mode === 'live' ? 'people' : 'test_people';
  const key = p.mode === 'live' ? 'person_id' : 'test_person_id';
  return `EXISTS (SELECT 1 FROM profile_relationships r
     JOIN profile_requests req ON req.relationship_id = r.id AND req.relationship_generation = r.relationship_generation
       AND req.org_id = r.org_id AND req.mode = r.mode AND req.pass_id = r.pass_id
     JOIN pass_profile_policies policy ON policy.org_id=req.org_id AND policy.mode=req.mode AND policy.pass_id=req.pass_id AND policy.id=req.pass_policy_id
       AND policy.family_id = ${b.bind(rel.familyId)} AND policy.action = ${b.bind(rel.action)}
       AND json_extract(policy.terms_json, '$.recipientId') = ${b.bind(rel.recipientId)}
     JOIN subject_links l ON l.id = r.subject_link_id AND l.ended_at IS NULL
     JOIN credential_subjects s ON s.id = l.subject_id AND s.status = 'active'
     JOIN ${table} person ON person.id = l.${key} AND person.status = 'active'
     WHERE r.org_id = pass.org_id AND r.mode = pass.mode AND r.pass_id = pass.id
       AND r.owner_generation = pass.owner_generation AND r.ended_at IS NULL
       AND req.id = ${b.bind(rel.requestId)}
       AND r.id = ${b.bind(rel.id)} AND r.relationship_generation = ${b.bind(rel.generation)}
       AND r.subject_id = ${b.bind(rel.subjectId)} AND l.id = ${b.bind(rel.linkId)}
       AND person.id = ${b.bind(rel.profileId)} AND person.user_id = ${b.bind(p.userId)})`;
}
