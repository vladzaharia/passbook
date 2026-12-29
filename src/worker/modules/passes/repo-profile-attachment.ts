import {
  type ProfileAttachment,
  supportsProfileCheck,
} from '../../../shared/contracts/profile-sharing.ts';
import { grant } from '../../platform/authority.ts';
import { exactlyOne, rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { exists, notExists, tenantCheck } from '../../platform/authority-cond.ts';
import { all, classifyD1Error, first } from '../../platform/db.ts';
import { AppError, ConflictError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from './http.ts';
import { type IssuedProfilePolicy, validProfilePins } from './profile-policies.ts';
import { membershipCapability, tenantPrincipal } from './repo-authority.ts';
import type { Pass } from './repo-map.ts';
import { noPendingTransfer } from './repo-pass-grant.ts';

interface Relationship {
  id: string;
  relationship_generation: number;
}

interface AttachmentRow {
  id: string;
  policy_id: string;
  policy_version: number;
  ask_at: string;
  reviewed_by: string;
  attachment_policy_epoch: number;
  attachment_owner_generation: number;
}

export async function existingProfileAttachment(
  db: D1Database,
  pass: Pass,
  actorId: string,
  key: string,
  input: ProfileAttachment,
): Promise<string | null> {
  const row = await first<AttachmentRow>(
    db,
    `SELECT id, policy_id, policy_version, ask_at, reviewed_by, attachment_policy_epoch, attachment_owner_generation FROM pass_profile_policies
    WHERE org_id = ? AND mode = ? AND pass_id = ? AND attachment_key = ?`,
    [pass.orgId, pass.mode, pass.id, key],
  );
  if (!row) return null;
  if (
    row.reviewed_by !== actorId ||
    row.policy_id !== input.check.policyId ||
    row.policy_version !== input.check.policyVersion ||
    row.ask_at !== input.check.askAt ||
    input.check.required ||
    row.attachment_policy_epoch !== input.expectedPolicyEpoch ||
    row.attachment_owner_generation !== input.expectedOwnerGeneration
  )
    throw new ValidationError(
      'The Idempotency-Key was used with a different request.',
      [],
      'IDEMPOTENCY_KEY_REUSED',
    );
  return row.id;
}

/** Recheck the policy, pass epoch and complete beneficiary set inside the write grant. */
export async function attachReviewedProfilePolicy(
  ctx: ServiceContext,
  pass: Pass,
  authority: Extract<TenantPassWrite, { kind: 'session' }>,
  pin: IssuedProfilePolicy,
  key: string,
  input: ProfileAttachment,
): Promise<string> {
  if (
    pin.required ||
    !supportsProfileCheck(pin.policy, false) ||
    input.check.policyId !== pin.policy.policyId ||
    input.check.policyVersion !== pin.policy.version ||
    input.check.askAt !== pin.askAt ||
    input.check.required !== pin.required ||
    !validProfilePins([pin]) ||
    pass.mode !== 'test' ||
    authority.mode !== 'test' ||
    authority.orgId !== pass.orgId ||
    !pass.releaseId
  )
    throw new ConflictError(
      'This pass cannot take that detail sharing policy.',
      'TEMPLATE_RELEASE_CONFLICT',
    );
  const db = ctx.env.DB;
  const rows = await all<Relationship>(
    db,
    `SELECT id, relationship_generation FROM profile_relationships
    WHERE org_id = ? AND mode = ? AND pass_id = ? AND ended_at IS NULL ORDER BY id`,
    [pass.orgId, pass.mode, pass.id],
  );
  const requests = rows.map((row) => ({ ...row, idNew: ctx.ids.id() }));
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.pass.profile_policy_attach',
    principal: tenantPrincipal(authority),
    target: pass.id,
    tables: ['pass_profile_policies', 'profile_requests'],
    codes: {
      stale: 'PASS_CONFLICT',
      lineage: 'PASS_CONFLICT',
      release: 'TEMPLATE_RELEASE_CONFLICT',
    },
    checks: [
      membershipCapability(authority.membershipId, 'passes:operate'),
      membershipCapability(authority.membershipId, 'templates:review'),
      rowIs(
        'passes',
        pass.id,
        {
          row_version: pass.rowVersion,
          owner_generation: input.expectedOwnerGeneration,
          release_id: pass.releaseId,
          status: 'active',
          deleted_at: null,
          removed_at: null,
          test_data_quarantined: 0,
        },
        'stale',
      ),
      noPendingTransfer(pass.id),
      exactlyOne(
        'profile_sharing_policies',
        {
          policy_id: pin.policy.policyId,
          version: pin.policy.version,
          terms_json: pin.termsJson,
          retired_at: null,
        },
        undefined,
        'release',
      ),
      rawCheck(
        'stale',
        'COALESCE((SELECT epoch FROM pass_profile_policy_epochs WHERE pass_id = ?), 0) = ?',
        [pass.id, input.expectedPolicyEpoch],
      ),
      // Match the publication limit even for direct attachments and retired policy versions.
      tenantCheck(
        'release',
        `NOT EXISTS(SELECT 1 FROM pass_profile_policies pinned
          JOIN profile_sharing_policies candidate
            ON candidate.org_id = {org} AND candidate.mode = {mode}
           AND candidate.policy_id = ? AND candidate.version = ?
          WHERE pinned.org_id = {org} AND pinned.mode = {mode} AND pinned.pass_id = ?
            AND json_extract(pinned.terms_json, '$.channel') = json_extract(candidate.terms_json, '$.channel'))`,
        [pin.policy.policyId, pin.policy.version, pass.id],
      ),
      // Adding a pin advances the pass epoch and closes existing projections.
      rawCheck(
        'stale',
        `NOT EXISTS(SELECT 1 FROM profile_requests WHERE pass_id=? AND state='approved')
          AND NOT EXISTS(SELECT 1 FROM profile_review_attempts WHERE pass_id=? AND expires_at>? AND state<>'used')
          AND NOT EXISTS(SELECT 1 FROM profile_desk_cases WHERE pass_id=? AND expires_at>? AND state<>'cancelled')
          AND NOT EXISTS(SELECT 1 FROM profile_first_uses WHERE pass_id=? AND cancelled_at IS NULL
            AND request_id IN (SELECT id FROM profile_requests WHERE pass_id=? AND state='pending'))`,
        [pass.id, pass.id, now, pass.id, now, pass.id, pass.id],
      ),
      rawCheck(
        'stale',
        '(SELECT COUNT(*) FROM profile_relationships WHERE pass_id = ? AND ended_at IS NULL) = ?',
        [pass.id, rows.length],
      ),
      ...rows.map((row) =>
        exactlyOne(
          'profile_relationships',
          {
            id: row.id,
            pass_id: pass.id,
            relationship_generation: row.relationship_generation,
            ended_at: null,
          },
          undefined,
          'stale',
        ),
      ),
    ],
  });
  g.assert('stale', [
    notExists('pass_profile_policies', {
      pass_id: pass.id,
      family_id: pin.policy.familyId,
      action: pin.policy.action,
    }),
  ]);
  g.insertSelect(
    'pass_profile_policies',
    [
      'id',
      'release_id',
      'policy_id',
      'policy_version',
      'family_id',
      'action',
      'required',
      'ask_at',
      'terms_json',
      'created_at',
      'source',
      'reviewed_by',
      'attachment_key',
      'attachment_policy_epoch',
      'attachment_owner_generation',
    ],
    [
      pin.id,
      pass.releaseId,
      pin.policy.policyId,
      pin.policy.version,
      pin.policy.familyId,
      pin.policy.action,
      false,
      pin.askAt,
      pin.termsJson,
      now,
      'reviewed_attachment',
      authority.userId,
      key,
      input.expectedPolicyEpoch,
      input.expectedOwnerGeneration,
    ],
    { from: { table: 'passes', where: { id: pass.id }, copy: { pass_id: 'id' } } },
  );
  g.assert('stale', [exists('pass_profile_policies', { id: pin.id })]);
  for (const relationship of requests) {
    g.insertSelect(
      'profile_requests',
      [
        'id',
        'pass_policy_id',
        'relationship_id',
        'relationship_generation',
        'state',
        'revision',
        'created_at',
      ],
      [
        relationship.idNew,
        pin.id,
        relationship.id,
        relationship.relationship_generation,
        pin.askAt === 'when_added' ? 'pending' : 'upcoming',
        1,
        now,
      ],
      {
        from: {
          table: 'profile_relationships',
          where: { id: relationship.id, ended_at: null },
          copy: { pass_id: 'pass_id' },
        },
      },
    );
    g.assert('stale', [exists('profile_requests', { id: relationship.idNew })]);
  }
  g.audit({
    at: now,
    orgId: pass.orgId,
    actorType: 'user',
    actorId: authority.userId,
    action: 'pass.profile_policy_attach',
    targetType: 'pass',
    targetId: pass.id,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: JSON.stringify({ policyId: pin.policy.policyId, version: pin.policy.version }),
  });
  try {
    await g.commit();
    return pin.id;
  } catch (error) {
    const classified = classifyD1Error(error);
    if (
      (error instanceof AppError && error.code === 'PASS_CONFLICT') ||
      classified?.kind === 'unique'
    ) {
      const prior = await existingProfileAttachment(db, pass, authority.userId, key, input);
      if (prior) return prior;
    }
    throw error;
  }
}

export async function readProfileAttachmentState(db: D1Database, pass: Pass) {
  const state = await first<{ expectedPolicyEpoch: number; expectedOwnerGeneration: number }>(
    db,
    `SELECT COALESCE(e.epoch, 0) AS expectedPolicyEpoch, p.owner_generation AS expectedOwnerGeneration
     FROM passes p LEFT JOIN pass_profile_policy_epochs e ON e.org_id = p.org_id AND e.mode = p.mode AND e.pass_id = p.id
     WHERE p.id = ? AND p.org_id = ? AND p.mode = ? AND p.deleted_at IS NULL`,
    [pass.id, pass.orgId, pass.mode],
  );
  if (!state) throw new ConflictError('The pass changed. Reload and retry.', 'PASS_CONFLICT');
  const policies = await all<{
    policyId: string;
    policyVersion: number;
    required: number;
    askAt: 'when_added' | 'first_scan';
  }>(
    db,
    `SELECT policy_id AS policyId, policy_version AS policyVersion, required, ask_at AS askAt
     FROM pass_profile_policies WHERE org_id = ? AND mode = ? AND pass_id = ? ORDER BY created_at, id`,
    [pass.orgId, pass.mode, pass.id],
  );
  return {
    ...state,
    policies: policies.map((policy) => ({ ...policy, required: policy.required === 1 })),
  };
}
