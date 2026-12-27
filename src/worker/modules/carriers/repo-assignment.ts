import type { SessionAuth } from '../../platform/auth.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import type { CardControlAuthority } from '../../platform/authority-card-control.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { classifyD1Error, first } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import type { Target } from './repo.ts';
import { writeControl } from './repo-holder-command.ts';

export async function commitCustody(g: Grant) {
  try {
    await g.commit();
  } catch (error) {
    const info = classifyD1Error(error, { triggers: true });
    if (
      info?.kind === 'unique' ||
      (info?.kind === 'trigger' &&
        [
          'card control changed',
          'carrier is not available',
          'carrier evidence mismatch',
          'carrier binding does not match assignment',
          'handover can only be used once',
        ].includes(info.detail))
    )
      throw new ConflictError(
        'The carrier changed. Check its custody and try again.',
        'CARRIER_CHANGED',
      );
    throw error;
  }
}

type Assignment =
  | { kind: 'registered'; handoffId: string; profileId: string; subjectId: string }
  | { kind: 'loan' | 'bearer'; expiresAt: number; ref: string };

export function insertAssignment(
  g: Grant,
  ctx: ServiceContext,
  target: Target,
  now: number,
  input: Assignment,
  ids = { assignmentId: ctx.ids.id(), bindingId: ctx.ids.id() },
) {
  const generation = target.generation + 1;
  const registered = input.kind === 'registered';
  g.insertSelect(
    'carrier_assignments',
    [
      'id',
      'carrier_id',
      'generation',
      'kind',
      'handoff_id',
      'test_person_id',
      'loan_ref',
      'bearer_issue_id',
      'starts_at',
      'ends_at',
    ],
    [
      ids.assignmentId,
      target.carrierId,
      generation,
      input.kind,
      registered ? input.handoffId : null,
      registered ? input.profileId : null,
      input.kind === 'loan' ? input.ref : null,
      input.kind === 'bearer' ? input.ref : null,
      now,
      registered ? null : input.expiresAt,
    ],
  );
  g.insertSelect(
    'credential_bindings',
    [
      'id',
      'carrier_id',
      'assignment_id',
      'assignment_generation',
      'credential_id',
      'pass_id',
      'subject_id',
      'owner_generation',
      'credential_generation',
      'state',
    ],
    [
      ids.bindingId,
      target.carrierId,
      ids.assignmentId,
      generation,
      target.credentialId,
      target.passId,
      registered ? input.subjectId : null,
      target.ownerGeneration,
      target.credentialGeneration,
      'active',
    ],
  );
  return { ...ids, generation };
}

interface HandoffTarget extends Target {
  orgId: string;
  handoffId: string;
  profileId: string;
  linkId: string;
  relationshipId: string;
  subjectId: string;
  recoveryEpoch: number;
}

export async function claimRegistered(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  tokenHash: string,
  replacing?: CardControlAuthority,
) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, true);
  const row = await first<HandoffTarget>(
    ctx.env.DB,
    `SELECT h.org_id AS orgId, h.id AS handoffId, h.pass_id AS passId, h.carrier_id AS carrierId,
        h.owner_generation AS ownerGeneration, h.credential_generation AS credentialGeneration,
        h.expected_generation AS generation, e.id AS credentialId, r.id AS relationshipId,
        r.subject_id AS subjectId, l.id AS linkId, person.id AS profileId, person.recovery_epoch AS recoveryEpoch
     FROM carrier_handoffs h JOIN profile_relationships r ON r.id = h.relationship_id AND r.ended_at IS NULL
     JOIN subject_links l ON l.id = r.subject_link_id AND l.ended_at IS NULL
     JOIN test_people person ON person.id = l.test_person_id AND person.status = 'active'
     JOIN carrier_environments e ON e.carrier_id = h.carrier_id AND e.state = 'commissioned'
     JOIN carriers c ON c.id = h.carrier_id AND c.generation = h.expected_generation AND c.custody_state = 'commissioned'
     WHERE h.pass_id = ? AND h.mode = 'test' AND h.token_hash = ? AND h.expires_at > ? AND h.used_at IS NULL
       AND EXISTS (SELECT 1 FROM carrier_stock_candidates candidate WHERE candidate.credential_id=e.id)
       AND person.user_id = ? AND ${guard.sql}`,
    [passId, tokenHash, now, session.userId, ...guard.params],
  );
  if (!row) throw new NotFoundError('Carrier unavailable.', 'CARRIER_UNAVAILABLE');
  const ids = { assignmentId: ctx.ids.id(), bindingId: ctx.ids.id() };
  const identity = {
    profileId: row.profileId,
    subjectId: row.subjectId,
    linkId: row.linkId,
    relationshipId: row.relationshipId,
  };
  const carrier = {
    id: row.carrierId,
    handoffId: row.handoffId,
    tokenHash,
    credentialId: row.credentialId,
    ...ids,
  };
  const g = grant(ctx, {
    principal: {
      kind: 'profile',
      mode: 'test',
      orgId: row.orgId,
      passId,
      ownerGeneration: row.ownerGeneration,
      userId: session.userId,
      sessionIdHash: session.sessionId,
      identity,
      carrier,
      ...(replacing ? { cardControl: replacing } : {}),
    },
    purpose: replacing ? 'org_mode.carrier.replace' : 'org_mode.carrier.claim',
    target: passId,
    tables: [
      'carrier_handoffs',
      'carrier_assignments',
      'credential_bindings',
      ...(replacing ? ['carrier_holder_actions'] : []),
    ],
    checks: [
      rawCheck('actor', guard.sql, guard.params),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM carrier_stock_candidates candidate
        WHERE candidate.org_id={org} AND candidate.mode={mode} AND candidate.credential_id=?)`,
        [row.credentialId],
      ),
      rowIs('test_people', row.profileId, { recovery_epoch: row.recoveryEpoch }),
    ],
  });
  g.update('carrier_handoffs', {
    where: { id: row.handoffId, pass_id: passId, used_at: null },
    set: { used_at: now },
    require: 'one',
    returning: ['id'],
  });
  const result = insertAssignment(
    g,
    ctx,
    row,
    now,
    {
      kind: 'registered',
      handoffId: row.handoffId,
      profileId: row.profileId,
      subjectId: row.subjectId,
    },
    ids,
  );
  if (replacing) writeControl(g, ctx, passId, row.profileId, replacing, now, ids.assignmentId);
  await commitCustody(g);
  return result;
}
