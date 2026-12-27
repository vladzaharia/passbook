import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { requireProfileScanner } from '../scan/profile-scanner.ts';
import { scanEpochsOf } from '../scan/scan-epochs.ts';
import {
  type Command,
  claimCommand,
  commandOf,
  expireCommand,
  finishCommand,
  receiptOf,
  registerLane,
} from './repo-passage.ts';

export interface PassageDevice {
  laneId: string;
  generation: number;
  encounterId: string;
  // The trusted local reader checks the encounter again immediately before a physical action.
  current(): boolean;
  pulse(command: Readonly<Command>): Promise<void>;
}
const changed = () => new ConflictError('Check the lane and encounter.', 'PASSAGE_CHANGED');

function manager(actor: ScanActor) {
  const { scannerId, sessionId } = requireProfileScanner(actor);
  if (
    actor.mode !== 'test' ||
    actor.role !== 'manager' ||
    actor.principal !== 'scanner' ||
    !actor.staff ||
    !scanEpochsOf(actor)?.scanner ||
    !scanEpochsOf(actor)?.session
  )
    throw new ForbiddenError();
  return { scannerId, sessionId, staffId: actor.staff.id };
}

export function provisionLane(ctx: ServiceContext, actor: ScanActor) {
  manager(actor);
  return registerLane(ctx, actor);
}

const commandDigest = (command: Command) =>
  sha256Hex(
    JSON.stringify([
      'PB-PASSAGE-1',
      command.id,
      command.laneId,
      command.generation,
      command.scannerId,
      command.sessionId,
      command.visitId,
      command.encounterId,
      command.operationKey,
      command.createdAt,
      command.expiresAt,
    ]),
  );

/** The outbox stays unresolved on any ambiguous controller outcome. Recovery never opens a lane. */
export async function deliverPassage(
  ctx: ServiceContext,
  actor: ScanActor,
  operationKey: string,
  device: PassageDevice,
) {
  manager(actor);
  const command = await commandOf(ctx, actor, operationKey);
  if (
    !command ||
    command.encounterId !== device.encounterId ||
    command.laneId !== device.laneId ||
    command.generation !== device.generation
  )
    throw changed();
  const receipt = await receiptOf(ctx, actor, command.id, 'pulse');
  if (receipt) return { state: 'sent' as const, replay: true };
  const now = ctx.clock.now();
  if (command.state === 'queued' && now >= command.expiresAt)
    await expireCommand(ctx, actor, command);
  if (
    command.state !== 'queued' ||
    now >= command.expiresAt ||
    now < command.createdAt ||
    !device.current()
  )
    throw changed();
  await claimCommand(ctx, actor, command, await commandDigest(command));
  if (ctx.clock.now() >= command.expiresAt || ctx.clock.now() < now || !device.current())
    throw changed();
  await device.pulse(command);
  return { state: 'sent' as const, replay: false };
}

export async function recordPassage(
  ctx: ServiceContext,
  actor: ScanActor,
  operationKey: string,
  evidence: { encounterId: string; kind: 'crossed' | 'recovery'; reference: string },
) {
  const { staffId } = manager(actor);
  const command = await commandOf(ctx, actor, operationKey);
  if (
    !command ||
    command.encounterId !== evidence.encounterId ||
    !evidence.reference ||
    evidence.reference.length > 96
  )
    throw changed();
  const digest = await sha256Hex(
    JSON.stringify([
      'PB-PASSAGE-EVIDENCE-1',
      await commandDigest(command),
      evidence.kind,
      evidence.reference,
      staffId,
    ]),
  );
  const previous = await receiptOf(ctx, actor, command.id, evidence.kind);
  if (previous) {
    if (previous.evidence_digest !== digest) throw changed();
    return { state: command.state, replay: true };
  }
  if (command.state !== 'sent') throw changed();
  await finishCommand(ctx, actor, command, evidence.kind, digest, staffId);
  return { state: evidence.kind === 'crossed' ? 'confirmed' : 'attended', replay: false };
}
