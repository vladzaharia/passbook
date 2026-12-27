import type { Commission, Handoff, Issue } from '../../../shared/contracts/carriers.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { commitCustody, insertAssignment } from './repo-assignment.ts';

export const unavailable = () => new NotFoundError('Carrier unavailable.', 'CARRIER_UNAVAILABLE');

export async function commissionStock(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: Commission,
) {
  const tag = await first<{ ref: string; system: string }>(
    ctx.env.DB,
    `SELECT tag_ref AS ref, system FROM nfc_tags t
     WHERE id = ? AND org_id = ? AND mode = 'test' AND status = 'active' AND lost_at IS NULL
       AND system = 'uid' AND NOT EXISTS (SELECT 1 FROM tag_bindings b WHERE b.tag_id = t.id AND b.ended_at IS NULL)`,
    [input.tagId, authority.orgId],
  );
  if (!tag) throw unavailable();
  const carrierId = ctx.ids.id();
  const state = input.condition === 'unknown' ? 'quarantined' : 'commissioned';
  const g = grant(ctx, {
    purpose: 'org_mode.carrier.commission',
    principal: tenantPrincipal(authority),
    tables: ['carriers', 'carrier_environments'],
    target: carrierId,
    checks: [
      ...capabilityChecks(authority),
      rowIs('nfc_tags', input.tagId, {
        tag_ref: tag.ref,
        system: 'uid',
        status: 'active',
        lost_at: null,
      }),
    ],
  });
  g.insertSelect(
    'carriers',
    ['id', 'lot_id', 'inventory_ref', 'profile', 'custody_state', 'created_at'],
    [carrierId, input.lotId, tag.ref, 'basic', state, ctx.clock.now()],
  );
  g.insertSelect(
    'carrier_environments',
    ['id', 'carrier_id', 'slot', 'system', 'tag_id', 'state'],
    [ctx.ids.id(), carrierId, 1, 'uid', input.tagId, state],
  );
  await commitCustody(g);
  return { carrierId, state, generation: 0 };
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

/** Resolve only the issuer's active assignment, with expiry enforced even before any cleanup. */
export function eligibleCarrierBinding(
  db: D1Database,
  orgId: string,
  mode: string,
  credentialId: string,
  now: number,
) {
  return first<{ passId: string; bindingId: string; generation: number }>(
    db,
    `SELECT b.pass_id AS passId, b.id AS bindingId, a.generation FROM credential_bindings b
      JOIN carrier_assignments a ON a.id = b.assignment_id AND a.generation = b.assignment_generation
      JOIN carriers c ON c.id = a.carrier_id AND c.generation = a.generation AND c.custody_state = 'assigned'
      JOIN carrier_environments e ON e.id = b.credential_id AND e.state = 'commissioned'
      JOIN nfc_tags t ON t.id = e.tag_id AND t.status = 'active' AND t.lost_at IS NULL
      JOIN passes p ON p.id = b.pass_id AND p.owner_generation = b.owner_generation
        AND p.credential_generation = b.credential_generation
      WHERE b.org_id = ? AND b.mode = ? AND b.credential_id = ? AND b.state = 'active'
        AND a.closed_at IS NULL AND a.starts_at <= ? AND (a.ends_at IS NULL OR a.ends_at > ?)
        AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
        AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id = p.id AND x.state = 'pending')
        AND (a.kind <> 'registered' OR EXISTS (
          SELECT 1 FROM profile_relationships r JOIN subject_links l ON l.id = r.subject_link_id
          JOIN credential_subjects cs ON cs.id = r.subject_id AND cs.status = 'active'
          JOIN test_people person ON person.id = l.test_person_id AND person.status = 'active'
          JOIN users u ON u.id = person.user_id AND u.status = 'active'
          WHERE r.pass_id = p.id AND r.subject_id = b.subject_id AND l.test_person_id = a.test_person_id
            AND r.ended_at IS NULL AND l.ended_at IS NULL))`,
    [orgId, mode, credentialId, now, now],
  );
}
