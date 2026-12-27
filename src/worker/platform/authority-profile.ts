import type { Mode } from '../../shared/contracts/common.ts';
import { STEP_UP_SECONDS } from '../../shared/sign-in.ts';
import { admissionBeneficiaryProof, bindPreselection } from './authority-admission.ts';
import { AuthorityError } from './authority-error.ts';
import type { Binds, GrantScope, Principal } from './authority-principal.ts';

export interface ProfilePrincipal {
  kind: 'profile';
  userId: string;
  sessionIdHash: string;
  orgId: string;
  mode: Mode;
  passId: string;
  ownerGeneration: number;
  admission?: { relationshipId: string; generation: number; approvalId: string };
  existingRelationship?: {
    id: string;
    requestId: string;
    deskChallengeId?: string;
    familyId: string;
    recipientId: string;
    action: string;
    generation: number;
    subjectId: string;
    linkId: string;
    profileId: string;
  };
  identity?: { profileId: string; subjectId: string; linkId: string; relationshipId: string };
  delegation?: { id: string; relationshipId: string; requestId: string; tokenHash?: string };
  carrier?: {
    id: string;
    handoffId: string;
    tokenHash: string;
    credentialId: string;
    assignmentId: string;
    bindingId: string;
  };
  invitation?: { id: string; tokenHash: string; slot: string };
}

const TABLES = {
  'org_mode.carrier.claim': ['carrier_handoffs', 'carrier_assignments', 'credential_bindings'],
  'org_mode.profile.desk_handoff': ['profile_desk_proofs'],
  'org_mode.profile.party': ['admission_preselections'],
  'org_mode.profile.party_revoke': ['admission_preselections'],
  'org_mode.profile.decision': [
    'profile_requests',
    'profile_checks',
    'profile_decisions',
    'profile_grant_fields',
  ],
  'org_mode.profile.delegate': ['person_delegations'],
  'org_mode.profile.accept_delegation': ['person_delegations'],
  'org_mode.profile.revoke_delegation': ['person_delegations'],
  'org_mode.profile.enroll': ['test_people'],
  'org_mode.profile.invite': ['beneficiary_invites'],
  'org_mode.profile.claim': [
    'beneficiary_invites',
    'credential_subjects',
    'subject_links',
    'profile_relationships',
    'profile_requests',
  ],
} as const;

const denied = () =>
  new AuthorityError('GRANT_BAD_PRINCIPAL', 'The personal grant must match its pass and purpose.');

export function assertProfileGrant(
  scope: GrantScope,
  p: Principal,
  input: { purpose: string; target?: string | undefined; tables?: readonly string[] | undefined },
) {
  const tables = TABLES[input.purpose as keyof typeof TABLES] as readonly string[] | undefined;
  if (!tables && p.kind !== 'profile') return;
  if (
    !tables ||
    p.kind !== 'profile' ||
    scope !== 'org_mode' ||
    input.target !== p.passId ||
    !input.tables ||
    input.tables.some((table) => !tables.includes(table))
  )
    throw denied();
  if (tables.includes('admission_preselections') !== !!p.admission) throw denied();
  if (
    p.admission &&
    (p.mode !== 'test' ||
      p.identity ||
      p.invitation ||
      p.carrier ||
      p.delegation ||
      p.existingRelationship)
  )
    throw denied();
  if (
    ['org_mode.profile.decision', 'org_mode.profile.desk_handoff'].includes(input.purpose) !==
    !!p.existingRelationship
  )
    throw denied();
  if (
    (input.purpose === 'org_mode.profile.desk_handoff') !==
    !!p.existingRelationship?.deskChallengeId
  )
    throw denied();
  if (p.existingRelationship && (p.identity || p.invitation || p.carrier || p.delegation))
    throw denied();
  if ((input.purpose === 'org_mode.carrier.claim') !== !!p.carrier) throw denied();
  if (p.carrier && (!p.identity || p.mode !== 'test' || p.invitation)) throw denied();
  if (input.purpose === 'org_mode.profile.enroll' && p.mode !== 'test') throw denied();
  if (input.purpose === 'org_mode.profile.invite' && p.invitation) throw denied();
  if (input.purpose === 'org_mode.profile.claim' && !p.identity) throw denied();
  if (tables.includes('person_delegations') !== !!p.delegation) throw denied();
  if (
    p.delegation &&
    (input.purpose === 'org_mode.profile.accept_delegation') !== !!p.delegation.tokenHash
  )
    throw denied();
}

/** Account ownership and a verified invitation are distinct proofs. Neither an email nor a UID enters this check. */
export function profileActorSql(p: ProfilePrincipal, now: number, b: Binds): string {
  const session = `EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id_hash = ${b.bind(p.sessionIdHash)} AND s.user_id = ${b.bind(p.userId)}
      AND u.status = 'active' AND s.client = 'web' AND s.amr = 'oidc' AND s.scope_org_id IS NULL AND s.revoked_at IS NULL
      AND s.auth_time BETWEEN ${b.bind(now - STEP_UP_SECONDS * 1000)} AND ${b.bind(now)}
      AND s.expires_at > ${b.bind(now)} AND s.idle_expires_at > ${b.bind(now)})`;
  const identity = p.identity
    ? p.mode === 'live'
      ? `EXISTS (SELECT 1 FROM people person WHERE person.id = ${b.bind(p.identity.profileId)}
          AND person.user_id = ${b.bind(p.userId)} AND person.status = 'active')`
      : `EXISTS (SELECT 1 FROM test_people person WHERE person.id = ${b.bind(p.identity.profileId)}
          AND person.user_id = ${b.bind(p.userId)} AND person.status = 'active'
          AND person.org_id = pass.org_id AND person.mode = pass.mode)`
    : '1';
  const proof = p.admission
    ? admissionBeneficiaryProof(p, b)
    : p.existingRelationship
      ? relationshipProof(p, b)
      : p.carrier
        ? carrierProof(p, now, b)
        : p.delegation
          ? delegationProof(p, now, b)
          : p.invitation
            ? `EXISTS (SELECT 1 FROM beneficiary_invites i WHERE i.id = ${b.bind(p.invitation.id)}
        AND i.org_id = pass.org_id AND i.mode = pass.mode AND i.pass_id = pass.id
        AND i.owner_generation = pass.owner_generation AND i.issuer_user_id = pass.owner_user_id
        AND i.beneficiary_slot = ${b.bind(p.invitation.slot)} AND i.token_hash = ${b.bind(p.invitation.tokenHash)}
        AND i.used_at IS NULL AND i.expires_at > ${b.bind(now)})`
            : `pass.owner_user_id = ${b.bind(p.userId)}`;
  return `SELECT pass.org_id, pass.mode, CASE WHEN ${session} AND ${identity} AND ${proof}
        AND pass.status = 'active' AND pass.deleted_at IS NULL AND pass.removed_at IS NULL
        AND pass.test_data_quarantined = 0 AND pass.owner_generation = ${b.bind(p.ownerGeneration)}
        AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = pass.id AND t.state = 'pending')
        THEN 1 ELSE 0 END AS actor_ok, o.status = 'active' AS org_ok, NULL AS limit_key
    FROM passes pass JOIN orgs o ON o.id = pass.org_id
    WHERE pass.id = ${b.bind(p.passId)} AND pass.org_id = ${b.bind(p.orgId)} AND pass.mode = ${b.bind(p.mode)}`;
}

export function profileUpdateAllowed(verb: string, table: string) {
  return (
    verb === 'updating' &&
    [
      'admission_preselections',
      'beneficiary_invites',
      'person_delegations',
      'carrier_handoffs',
      'profile_requests',
      'profile_checks',
    ].includes(table)
  );
}

/** Constrain every profile write to the authenticated pass and the one account. */
export function profileBind(
  p: Principal,
  table: string,
  named: Record<string, unknown>,
  verb: string | null,
) {
  if (p.kind !== 'profile') return;
  if (verb && !profileUpdateAllowed(verb, table)) throw denied();
  if (p.admission) return bindPreselection(p, table, named, verb);
  if (p.existingRelationship) {
    const rel = p.existingRelationship;
    if (
      table === 'profile_checks' &&
      named.subject_id === rel.subjectId &&
      named.family_id === rel.familyId &&
      named.recipient_id === rel.recipientId &&
      named.action === rel.action
    )
      return;
    if (named.pass_id !== p.passId) throw denied();
    if (table === 'profile_decisions' && named.session_id_hash !== p.sessionIdHash) throw denied();
    if (
      table === 'profile_desk_proofs' &&
      !verb &&
      named.request_id === rel.requestId &&
      named.challenge_id === rel.deskChallengeId &&
      named.actor_user_id === p.userId &&
      named.session_id_hash === p.sessionIdHash
    )
      return;
    if (table === 'profile_requests' && verb && named.id === rel.requestId) return;
    if (
      ['profile_decisions', 'profile_grant_fields'].includes(table) &&
      named.request_id === rel.requestId
    )
      return;
    throw denied();
  }
  if (
    table === 'carrier_handoffs' &&
    (!verb || named.id !== p.carrier?.handoffId || named.pass_id !== p.passId)
  )
    throw denied();
  if (
    table === 'carrier_assignments' &&
    (!p.carrier ||
      named.id !== p.carrier.assignmentId ||
      named.handoff_id !== p.carrier.handoffId ||
      named.carrier_id !== p.carrier.id ||
      named.test_person_id !== p.identity?.profileId ||
      named.kind !== 'registered')
  )
    throw denied();
  if (
    table === 'credential_bindings' &&
    (!p.carrier ||
      named.id !== p.carrier.bindingId ||
      named.assignment_id !== p.carrier.assignmentId ||
      named.credential_id !== p.carrier.credentialId ||
      named.carrier_id !== p.carrier.id ||
      named.pass_id !== p.passId ||
      named.subject_id !== p.identity?.subjectId)
  )
    throw denied();
  if (table === 'person_delegations') {
    if (
      !p.delegation ||
      named.id !== p.delegation.id ||
      named.pass_id !== p.passId ||
      named.relationship_id !== p.delegation.relationshipId ||
      named.request_id !== p.delegation.requestId
    )
      throw denied();
  }
  if (table === 'credential_subjects' && named.id !== p.identity?.subjectId) throw denied();
  if (
    table === 'subject_links' &&
    (named.id !== p.identity?.linkId ||
      named.subject_id !== p.identity?.subjectId ||
      named[p.mode === 'live' ? 'person_id' : 'test_person_id'] !== p.identity?.profileId)
  )
    throw denied();
  if (
    table === 'profile_relationships' &&
    (named.id !== p.identity?.relationshipId ||
      named.subject_id !== p.identity?.subjectId ||
      named.subject_link_id !== p.identity?.linkId)
  )
    throw denied();
  // A request copies the pass from its pinned policy. Its composite FK also fixes the pass via the relationship.
  if (table === 'profile_requests' && named.relationship_id !== p.identity?.relationshipId)
    throw denied();
  if (table === 'test_people' && named.user_id !== p.userId) throw denied();
  if (
    table === 'profile_relationships' ||
    table === 'beneficiary_invites' ||
    (table === 'profile_requests' && named.pass_id !== undefined)
  ) {
    if (named.pass_id !== p.passId) throw denied();
  }
  if (
    table === 'profile_relationships' &&
    (named.beneficiary_slot !== (p.invitation?.slot ?? 'self') ||
      named.owner_generation !== p.ownerGeneration)
  )
    throw denied();
  if (
    table === 'beneficiary_invites' &&
    (verb ? named.id !== p.invitation?.id : named.issuer_user_id !== p.userId)
  )
    throw denied();
}

function delegationProof(p: ProfilePrincipal, now: number, b: Binds): string {
  const d = p.delegation;
  if (!d) throw denied();
  const actor = d.tokenHash
    ? `EXISTS (SELECT 1 FROM person_delegations pd WHERE pd.id = ${b.bind(d.id)}
          AND pd.relationship_id = rel.id AND pd.request_id = req.id AND pd.invitation_hash = ${b.bind(d.tokenHash)}
          AND pd.delegate_user_id IS NULL AND pd.revoked_at IS NULL AND pd.expires_at > ${b.bind(now)})`
    : `person.user_id = ${b.bind(p.userId)}`;
  const profileTable = p.mode === 'live' ? 'people' : 'test_people';
  const profileId = p.mode === 'live' ? 'person_id' : 'test_person_id';
  return `EXISTS (SELECT 1 FROM profile_relationships rel
    JOIN subject_links l ON l.id = rel.subject_link_id AND l.ended_at IS NULL
    JOIN credential_subjects cs ON cs.id = l.subject_id AND cs.status = 'active'
    JOIN ${profileTable} person ON person.id = l.${profileId} AND person.status = 'active'
    JOIN users beneficiary ON beneficiary.id = person.user_id AND beneficiary.status = 'active'
    JOIN profile_requests req ON req.relationship_id = rel.id AND req.relationship_generation = rel.relationship_generation
    WHERE ${actor} AND rel.org_id = pass.org_id AND rel.mode = pass.mode AND rel.pass_id = pass.id
      AND rel.id = ${b.bind(d.relationshipId)} AND req.id = ${b.bind(d.requestId)}
      AND rel.owner_generation = pass.owner_generation AND rel.ended_at IS NULL)`;
}

function carrierProof(p: ProfilePrincipal, now: number, b: Binds): string {
  const c = p.carrier;
  const i = p.identity;
  if (!c || !i) throw denied();
  return `EXISTS (SELECT 1 FROM carrier_handoffs h
      JOIN profile_relationships r ON r.id = h.relationship_id AND r.relationship_generation = h.relationship_generation
      JOIN subject_links l ON l.id = r.subject_link_id AND l.ended_at IS NULL
      JOIN credential_subjects cs ON cs.id = l.subject_id AND cs.status = 'active'
      JOIN carriers carrier ON carrier.id = h.carrier_id AND carrier.generation = h.expected_generation
      JOIN carrier_environments e ON e.carrier_id = carrier.id AND e.state = 'commissioned'
      WHERE h.org_id = pass.org_id AND h.mode = pass.mode AND h.pass_id = pass.id
        AND h.owner_generation = pass.owner_generation AND h.credential_generation = pass.credential_generation
        AND h.id = ${b.bind(c.handoffId)} AND h.token_hash = ${b.bind(c.tokenHash)}
        AND h.used_at IS NULL AND h.expires_at > ${b.bind(now)}
        AND carrier.id = ${b.bind(c.id)} AND carrier.custody_state = 'commissioned'
        AND e.id = ${b.bind(c.credentialId)} AND r.ended_at IS NULL AND r.owner_generation = pass.owner_generation
        AND r.id = ${b.bind(i.relationshipId)} AND r.subject_id = ${b.bind(i.subjectId)}
        AND l.id = ${b.bind(i.linkId)} AND l.test_person_id = ${b.bind(i.profileId)})`;
}

function relationshipProof(p: ProfilePrincipal, b: Binds): string {
  const rel = p.existingRelationship;
  if (!rel) throw denied();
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
