import { AuthorityError } from './authority-error.ts';
import type { Binds } from './authority-principal.ts';
import type { ProfilePrincipal } from './authority-profile.ts';

export function relationshipProof(p: ProfilePrincipal, b: Binds, now: number): string {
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
       AND person.id = ${b.bind(rel.profileId)} AND ${rel.decisionFor ? delegatedDecision(p, b, now, rel.decisionFor) : `person.user_id = ${b.bind(p.userId)}`})`;
}
function delegatedDecision(
  p: ProfilePrincipal,
  b: Binds,
  now: number,
  choice: { id: string; beneficiaryUserId: string; operation: 'accept' | 'decline' },
) {
  return `person.user_id=${b.bind(choice.beneficiaryUserId)}
   AND EXISTS(SELECT 1 FROM users u WHERE u.id=person.user_id AND u.status='active')
   AND EXISTS(SELECT 1 FROM person_delegations d
     JOIN person_delegations preview ON preview.request_id=d.request_id AND preview.relationship_id=d.relationship_id
       AND preview.relationship_generation=d.relationship_generation AND preview.action='preview'
       AND preview.delegate_user_id=d.delegate_user_id AND preview.revoked_at IS NULL
       AND preview.accepted_at<=${b.bind(now)} AND preview.expires_at>${b.bind(now)}
     WHERE d.org_id=pass.org_id AND d.mode=pass.mode AND d.pass_id=pass.id AND d.request_id=req.id
       AND d.relationship_id=r.id AND d.relationship_generation=r.relationship_generation
       AND d.id=${b.bind(choice.id)} AND d.delegate_user_id=${b.bind(p.userId)}
       AND d.action=${b.bind(choice.operation)} AND d.revoked_at IS NULL
       AND d.accepted_at<=${b.bind(now)} AND d.expires_at>${b.bind(now)}
       AND d.purpose=json_extract(policy.terms_json,'$.purpose')
       AND d.audience_ref=json_extract(policy.terms_json,'$.recipientId')
       AND d.outputs_json=json_extract(policy.terms_json,'$.outputs'))`;
}
