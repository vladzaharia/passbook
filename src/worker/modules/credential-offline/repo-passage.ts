import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest } from '../scan/profile-scanner.ts';
import { scanEpochsOf } from '../scan/scan-epochs.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';

export async function registerLane(ctx: ServiceContext, actor: ScanActor) {
  const now = ctx.clock.now();
  const epochs = scanEpochsOf(actor);
  if (!epochs?.scanner || !epochs.session) throw new Error('Missing scanner epochs.');
  const id = ctx.ids.id();
  const generation = epochs.scanner.credential;
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.passage_register',
    now,
    tables: ['passage_lanes'],
    checks: [
      tenantCheck(
        'lineage',
        `NOT EXISTS(SELECT 1 FROM passage_lanes lane
      WHERE lane.org_id={org} AND lane.mode={mode} AND lane.scanner_id=? AND lane.retired_at IS NULL)`,
        [epochs.scanner.id],
      ),
    ],
  });
  g.insertSelect(
    'passage_lanes',
    [
      'id',
      'scanner_id',
      'session_id',
      'scanner_generation',
      'config_generation',
      'session_generation',
      'generation',
      'commissioned_at',
    ],
    [
      id,
      epochs.scanner.id,
      epochs.session.id,
      epochs.scanner.credential,
      epochs.scanner.config,
      epochs.session.config,
      generation,
      now,
    ],
  );
  g.assert('lineage', [exists('passage_lanes', { id, generation, retired_at: null })]);
  await g.commit();
  return { id, generation };
}

export interface Command {
  id: string;
  laneId: string;
  generation: number;
  scannerId: string;
  sessionId: string;
  encounterId: string;
  operationKey: string;
  visitId: string;
  createdAt: number;
  expiresAt: number;
  state: 'queued' | 'sent' | 'confirmed' | 'expired' | 'attended';
}

export function commandOf(ctx: ServiceContext, actor: ScanActor, operationKey: string) {
  return first<Command>(
    ctx.env.DB,
    `SELECT id,lane_id AS laneId,generation,scanner_id AS scannerId,
    session_id AS sessionId,encounter_id AS encounterId,operation_key AS operationKey,
    visit_id AS visitId,created_at AS createdAt,expires_at AS expiresAt,state
    FROM passage_commands WHERE org_id=? AND mode='test' AND scanner_id=? AND session_id=? AND operation_key=?`,
    [actor.orgId, actor.scanner?.id, actor.scanningSession?.id, operationKey],
  );
}
export function receiptOf(ctx: ServiceContext, actor: ScanActor, id: string, kind: string) {
  return first<{ evidence_digest: string }>(
    ctx.env.DB,
    `SELECT evidence_digest FROM passage_receipts
    WHERE org_id=? AND mode='test' AND command_id=? AND kind=?`,
    [actor.orgId, id, kind],
  );
}

export async function claimCommand(
  ctx: ServiceContext,
  actor: ScanActor,
  command: Command,
  digest: string,
) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.passage_deliver',
    now,
    tables: ['passage_commands', 'passage_receipts'],
    checks: [
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM passage_commands cmd
      JOIN passage_lanes lane ON lane.id=cmd.lane_id AND lane.generation=cmd.generation
      JOIN scanners scanner ON scanner.id=lane.scanner_id AND scanner.credential_epoch=lane.scanner_generation
        AND scanner.config_epoch=lane.config_generation
      JOIN scanning_sessions sess ON sess.id=lane.session_id AND sess.config_epoch=lane.session_generation
      JOIN scans visit ON visit.id=cmd.visit_id AND visit.state='done' AND visit.outcome='ok'
        AND visit.undone_by IS NULL AND visit.action_kind='check_in' AND visit.direction IS NOT 'out'
      JOIN scan_presentations proof ON proof.id=cmd.encounter_id AND proof.operation_key=cmd.operation_key
        AND proof.state='used' AND proof.pass_id=visit.pass_id AND proof.actor_digest=?
      JOIN scan_presentation_bindings binding ON binding.binding_id=proof.binding_id
        AND binding.binding_revision=proof.binding_revision AND binding.credential_id=proof.credential_id
        AND binding.credential_generation=proof.credential_generation AND binding.owner_generation=proof.owner_generation
        AND binding.lifecycle_generation=proof.lifecycle_generation AND binding.policy_epoch=proof.policy_epoch
        AND binding.relationship_id=proof.relationship_id AND binding.relationship_generation=proof.relationship_generation
        AND binding.assignment_id=proof.assignment_id AND binding.assignment_generation=proof.assignment_generation
        AND binding.starts_at<=? AND (binding.ends_at IS NULL OR binding.ends_at>?)
      JOIN scan_gates gate ON gate.last_scan_id=visit.id AND gate.pass_id=visit.pass_id AND gate.state IN ('in','used')
      WHERE cmd.org_id={org} AND cmd.mode={mode} AND cmd.id=? AND cmd.state='queued'
        AND cmd.scanner_id=? AND cmd.session_id=? AND cmd.generation=? AND cmd.encounter_id=?
        AND lane.retired_at IS NULL AND proof.expires_at>cmd.created_at AND cmd.created_at<=? AND cmd.expires_at>?)`,
        [
          await profileActorDigest(actor),
          now,
          now,
          command.id,
          command.scannerId,
          command.sessionId,
          command.generation,
          command.encounterId,
          now,
          now,
        ],
      ),
    ],
  });
  g.update('passage_commands', {
    where: { id: command.id, state: 'queued' },
    set: { state: 'sent', dispatched_at: now },
  });
  g.insertSelect(
    'passage_receipts',
    ['id', 'command_id', 'kind', 'recorded_at', 'evidence_digest'],
    [ctx.ids.id(), command.id, 'pulse', now, digest],
  );
  g.assert('lineage', [
    exists('passage_commands', { id: command.id, state: 'sent', dispatched_at: now }),
  ]);
  await g.commit();
}

export async function expireCommand(ctx: ServiceContext, actor: ScanActor, command: Command) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.passage_deliver',
    now,
    tables: ['passage_commands'],
    checks: [
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM passage_commands cmd
      WHERE cmd.org_id={org} AND cmd.mode={mode} AND cmd.id=? AND cmd.state='queued'
        AND cmd.scanner_id=? AND cmd.session_id=? AND cmd.generation=? AND cmd.expires_at<=?)`,
        [command.id, command.scannerId, command.sessionId, command.generation, now],
      ),
    ],
  });
  g.update('passage_commands', {
    where: { id: command.id, state: 'queued' },
    set: { state: 'expired', finished_at: now },
  });
  g.assert('lineage', [
    exists('passage_commands', { id: command.id, state: 'expired', finished_at: now }),
  ]);
  await g.commit();
}

export async function finishCommand(
  ctx: ServiceContext,
  actor: ScanActor,
  command: Command,
  kind: 'recovery' | 'crossed',
  digest: string,
  staffId: string,
) {
  const now = ctx.clock.now();
  const state = kind === 'crossed' ? 'confirmed' : 'attended';
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.passage_finish',
    now,
    tables: ['passage_commands', 'passage_receipts'],
    checks: [
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM passage_commands cmd
      WHERE cmd.org_id={org} AND cmd.mode={mode} AND cmd.id=? AND cmd.state='sent'
      AND cmd.scanner_id=? AND cmd.session_id=? AND cmd.generation=? AND cmd.encounter_id=?)`,
        [command.id, command.scannerId, command.sessionId, command.generation, command.encounterId],
      ),
    ],
  });
  g.insertSelect(
    'passage_receipts',
    ['id', 'command_id', 'kind', 'recorded_at', 'evidence_digest', 'staff_id'],
    [ctx.ids.id(), command.id, kind, now, digest, staffId],
  );
  g.update('passage_commands', {
    where: { id: command.id, state: 'sent' },
    set: { state, finished_at: now },
  });
  g.assert('lineage', [exists('passage_commands', { id: command.id, state, finished_at: now })]);
  await g.commit();
}
