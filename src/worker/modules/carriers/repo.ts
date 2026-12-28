import type { Commission, Handoff, Issue } from '../../../shared/contracts/carriers.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { first } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { recordChecks } from '../credential-offline/repo-record-trust.ts';
import { tagSlot } from '../nfc/repo-tags-write.ts';
import { TAGS_PER_ORG_MODE } from '../nfc/tags.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import {
  capabilityChecks,
  membershipCapability,
  tenantPrincipal,
} from '../passes/repo-authority.ts';
import { commitCustody, insertAssignment } from './repo-assignment.ts';
import { eligibleCarrierSql } from './repo-eligibility.ts';

export const unavailable = () => new NotFoundError('Carrier unavailable.', 'CARRIER_UNAVAILABLE');

type Stock =
  | Extract<Commission, { tagId: string }>
  | {
      lotId: string;
      condition: 'verified_stock';
      blank: { ref: string; hint: string };
    };

function blankChecks(ctx: ServiceContext, authority: TenantPassWrite) {
  if (authority.kind !== 'session') throw new ForbiddenError();
  return [
    ...recordChecks(ctx, authority),
    membershipCapability(authority.membershipId, 'passes:operate'),
    entitled('nfc', 'basic'),
    tagSlot(),
    tenantCheck(
      'lineage',
      '(SELECT COUNT(*) FROM nfc_tags t WHERE t.org_id = {org} AND t.mode = {mode}) < ?',
      [TAGS_PER_ORG_MODE],
    ),
  ];
}

async function unboundTag(ctx: ServiceContext, orgId: string, tagId: string) {
  const tag = await first<{ ref: string }>(
    ctx.env.DB,
    `SELECT tag_ref AS ref FROM nfc_tags t
     WHERE id = ? AND org_id = ? AND mode = 'test' AND status = 'active' AND lost_at IS NULL
       AND system = 'uid' AND NOT EXISTS (SELECT 1 FROM tag_bindings b WHERE b.tag_id = t.id AND b.ended_at IS NULL)`,
    [tagId, orgId],
  );
  if (!tag) throw unavailable();
  return tag;
}

export async function commissionStock(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: Stock,
) {
  const tagId = 'blank' in input ? ctx.ids.id() : input.tagId;
  const tag = 'blank' in input ? input.blank : await unboundTag(ctx, authority.orgId, tagId);
  const carrierId = ctx.ids.id();
  const now = ctx.clock.now();
  const state = input.condition === 'unknown' ? 'quarantined' : 'commissioned';
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.commission',
    principal: tenantPrincipal(authority),
    tables: ['carriers', 'carrier_environments', ...('blank' in input ? ['nfc_tags'] : [])],
    target: carrierId,
    checks:
      'blank' in input
        ? blankChecks(ctx, authority)
        : [
            ...capabilityChecks(authority),
            rowIs('nfc_tags', tagId, {
              tag_ref: tag.ref,
              system: 'uid',
              status: 'active',
              lost_at: null,
            }),
          ],
  });
  if ('blank' in input && authority.kind === 'session') {
    g.insertSelect(
      'nfc_tags',
      ['id', 'tag_ref', 'system', 'hint', 'created_at'],
      [tagId, tag.ref, 'uid', input.blank.hint, now],
    );
    grantedAudit(g, ctx, {
      orgId: authority.orgId,
      actorType: 'user',
      actorId: authority.userId,
      action: 'tag.commissioned',
      targetType: 'tag',
      targetId: tagId,
      detail: { mode: 'test', profile: 'basic', carrierId },
    });
  }
  g.insertSelect(
    'carriers',
    ['id', 'lot_id', 'inventory_ref', 'profile', 'custody_state', 'created_at'],
    [carrierId, input.lotId, tag.ref, 'basic', state, now],
  );
  g.insertSelect(
    'carrier_environments',
    ['id', 'carrier_id', 'slot', 'system', 'tag_id', 'state'],
    [ctx.ids.id(), carrierId, 1, 'uid', tagId, state],
  );
  g.assert('lineage', [exists('carrier_environments', { carrier_id: carrierId, tag_id: tagId })]);
  await commitCustody(g);
  return {
    carrierId,
    state,
    generation: 0,
    ...('blank' in input ? { hint: input.blank.hint } : {}),
  };
}

export interface Target {
  carrierId: string;
  credentialId: string;
  passId: string;
  generation: number;
  ownerGeneration: number;
  credentialGeneration: number;
}

async function target(ctx: ServiceContext, authority: TenantPassWrite, input: Handoff | Issue) {
  const row = await first<Target>(
    ctx.env.DB,
    `SELECT c.id AS carrierId, e.id AS credentialId, p.id AS passId, c.generation,
      p.owner_generation AS ownerGeneration, p.credential_generation AS credentialGeneration
     FROM carriers c JOIN carrier_environments e ON e.carrier_id = c.id AND e.state = 'commissioned'
     JOIN passes p ON p.org_id = c.org_id AND p.mode = c.mode
     WHERE c.org_id = ? AND c.mode = 'test' AND c.id = ? AND c.custody_state = 'commissioned'
       AND c.generation = ? AND p.id = ? AND p.status = 'active' AND p.removed_at IS NULL
       AND EXISTS (SELECT 1 FROM carrier_stock_candidates candidate WHERE candidate.credential_id=e.id)
       AND p.deleted_at IS NULL AND p.test_data_quarantined = 0
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')`,
    [authority.orgId, input.carrierId, input.expectedGeneration, input.passId],
  );
  if (!row) throw unavailable();
  const checks = [
    ...capabilityChecks(authority),
    rowIs('carriers', row.carrierId, { generation: row.generation, custody_state: 'commissioned' }),
    rowIs('carrier_environments', row.credentialId, {
      carrier_id: row.carrierId,
      state: 'commissioned',
    }),
    tenantCheck(
      'lineage',
      `EXISTS(SELECT 1 FROM carrier_stock_candidates candidate
      WHERE candidate.org_id={org} AND candidate.mode={mode} AND candidate.credential_id=?)`,
      [row.credentialId],
    ),
    rowIs('passes', row.passId, {
      owner_generation: row.ownerGeneration,
      credential_generation: row.credentialGeneration,
      status: 'active',
      removed_at: null,
      deleted_at: null,
      test_data_quarantined: 0,
    }),
    rawCheck(
      'lineage',
      "NOT EXISTS (SELECT 1 FROM pass_credential_transfers WHERE pass_id = ? AND state = 'pending')",
      [row.passId],
    ),
    // A pending handoff reserves this generation against any other handoff or anonymous issue.
    tenantCheck(
      'lineage',
      `NOT EXISTS (SELECT 1 FROM carrier_handoffs h
        WHERE h.org_id={org} AND h.mode={mode} AND h.carrier_id=? AND h.expected_generation=?
        AND h.used_at IS NULL AND h.expires_at>?)`,
      [row.carrierId, row.generation, ctx.clock.now()],
    ),
  ];
  return { row, checks, principal: tenantPrincipal(authority) };
}

export async function saveHandoff(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: Handoff,
  tokenHash: string,
  expiresAt: number,
) {
  const { row, checks, principal } = await target(ctx, authority, input);
  const relation = await first<{ generation: number }>(
    ctx.env.DB,
    `SELECT relationship_generation AS generation FROM profile_relationships
      WHERE org_id = ? AND mode = 'test' AND id = ? AND pass_id = ? AND owner_generation = ? AND ended_at IS NULL`,
    [authority.orgId, input.relationshipId, row.passId, row.ownerGeneration],
  );
  if (!relation) throw unavailable();
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.handoff',
    principal,
    target: row.passId,
    tables: ['carrier_handoffs'],
    checks: [
      ...checks,
      rowIs('profile_relationships', input.relationshipId, {
        pass_id: row.passId,
        relationship_generation: relation.generation,
        owner_generation: row.ownerGeneration,
        ended_at: null,
      }),
    ],
  });
  g.insertSelect(
    'carrier_handoffs',
    [
      'id',
      'carrier_id',
      'pass_id',
      'relationship_id',
      'relationship_generation',
      'owner_generation',
      'credential_generation',
      'expected_generation',
      'token_hash',
      'expires_at',
    ],
    [
      ctx.ids.id(),
      row.carrierId,
      row.passId,
      input.relationshipId,
      relation.generation,
      row.ownerGeneration,
      row.credentialGeneration,
      row.generation,
      tokenHash,
      expiresAt,
    ],
  );
  await commitCustody(g);
}

export async function issueAnonymous(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: Issue,
) {
  const { row, checks, principal } = await target(ctx, authority, input);
  const now = ctx.clock.now();
  if (input.expiresAt <= now) throw new ConflictError('The assignment must end after it starts.');
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.issue',
    principal,
    target: row.passId,
    tables: ['carrier_assignments', 'credential_bindings'],
    checks: [...checks, rowIs('passes', row.passId, { owner_user_id: null, holder_email: null })],
  });
  const result = insertAssignment(g, ctx, row, now, {
    kind: input.kind,
    expiresAt: input.expiresAt,
    ref: ctx.ids.id(),
  });
  await commitCustody(g);
  return result;
}

export function managedTag(db: D1Database, orgId: string, mode: string, tagId: string) {
  return first(
    db,
    'SELECT 1 FROM carrier_environments WHERE org_id = ? AND mode = ? AND tag_id = ?',
    [orgId, mode, tagId],
  );
}

export function eligibleCarrierBinding(
  db: D1Database,
  orgId: string,
  mode: string,
  credentialId: string,
  now: number,
) {
  return first<{ passId: string; bindingId: string; generation: number }>(
    db,
    `SELECT b.pass_id AS passId, b.id AS bindingId, assignment.generation ${eligibleCarrierSql}
      AND b.org_id = ? AND b.mode = ? AND b.credential_id = ?`,
    [now, now, orgId, mode, credentialId],
  );
}
