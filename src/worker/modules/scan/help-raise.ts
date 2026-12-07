import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import {
  SCAN_HELP_LIFETIME_MS,
  type ScanHelpRaise,
  type ScanHelpRequest,
} from '../../../shared/contracts/scan-help.ts';
import { isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { scopeSessionId } from './actor.ts';
import { minimumFor } from './badge-level.ts';
import type { ScanActor } from './guard.ts';
import { helpAvailable } from './help-available.ts';
import { requireApprovalsReach } from './help-gate.ts';
import { sessionMinimum } from './help-level.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import { deriveHelpFacts } from './help-raise-facts.ts';
import { reachableResponders } from './help-reach.ts';
import { isPracticeMirror } from './practice-manager.ts';
import { respondAfterDelay } from './practice-responder.ts';
import { pushHelp } from './push.ts';
import { helpById, helpByKey, helpOf, insertHelp, remoteApprovalsOn } from './repo-help.ts';
import { helpLoad } from './repo-help-load.ts';

const HELP_TOPICS = new Set(['kiosk_help', 'scanner_help']);
const KIOSK_TOPICS = new Set(['kiosk_help', 'kiosk_admit']);
export const RAISES_PER_WINDOW = 20;
/** A kiosk's `kiosk_admit` raises in the 10-minute window: a guest cannot ring staff over and over. */
export const ADMIT_RAISES_PER_WINDOW = 5;
export const OPEN_PER_DEVICE = 3;
export const OPEN_PER_SESSION = 100;
export const KIOSK_COOLDOWN_MS = 30_000;

/**
 * A scan device or a kiosk asks for approval or help. The server re-derives every fact, applies the
 * limits and rings the session's devices once the row is in. Raising again with the same key returns the row.
 */
export async function raiseHelp(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ScanHelpRaise,
): Promise<{
  request: ScanHelpRequest;
  responders: number;
  needsLevel?: AssuranceLevel;
  reachable?: boolean;
}> {
  const scanner = actor.scanner;
  const role = scanner?.deviceRole;
  if (actor.principal !== 'scanner' || !scanner || (!isStaffDeviceRole(role) && !isKioskRole(role)))
    throw helpError('HELP_FORBIDDEN', 'Only a scan device or a kiosk can ask for help.');
  const kiosk = isKioskRole(role);
  if (kiosk ? !KIOSK_TOPICS.has(req.topic) : req.topic.startsWith('kiosk_'))
    throw new ValidationError('This device cannot ask that.', []);
  if ((req.kind === 'help') !== HELP_TOPICS.has(req.topic))
    throw new ValidationError('The kind does not fit the topic.', []);
  const sessionId = scopeSessionId(actor);
  if (!sessionId) throw helpError('HELP_FORBIDDEN', 'This device is not in a session.');
  const { orgId, mode } = actor;
  const db = ctx.env.DB;
  const seen = await helpByKey(db, orgId, mode, scanner.id, req.idempotencyKey);
  if (seen) return { request: helpOf(seen), responders: 0 };
  if (req.kind === 'approval' && !(await remoteApprovalsOn(db, orgId, mode, sessionId)))
    throw helpError('HELP_FORBIDDEN', 'This session does not allow remote approval.');
  await requireApprovalsReach(ctx, actor);
  if (req.topic === 'scanner_help' && !(await helpAvailable(ctx, actor)))
    throw helpError('HELP_FORBIDDEN', 'No manager can be called here.');
  const now = ctx.clock.now();
  const load = await helpLoad(db, { orgId, mode, sessionId, scannerId: scanner.id, now });
  if (
    load.recent >= RAISES_PER_WINDOW ||
    (req.topic === 'kiosk_admit' && load.recentAdmit >= ADMIT_RAISES_PER_WINDOW) ||
    load.open >= (kiosk ? 1 : OPEN_PER_DEVICE) ||
    load.sessionOpen >= OPEN_PER_SESSION ||
    (kiosk && load.lastCancelAt !== null && now - load.lastCancelAt < KIOSK_COOLDOWN_MS)
  ) {
    ctx.log.warn('scan.help.limited', { orgId, code: 'HELP_LIMIT' });
    throw helpError('HELP_LIMIT', 'Too many requests. Wait a moment.');
  }
  const facts = await deriveHelpFacts(ctx, actor, req);
  const { policy } = await readBadgePolicy(ctx, orgId);
  const needsLevel = minimumFor('networkedApprove', policy, sessionMinimum(actor));
  const id = ctx.ids.id();
  try {
    await insertHelp(db, {
      ...facts,
      id,
      orgId,
      mode,
      sessionId,
      zoneId: null,
      requesterScannerId: scanner.id,
      requesterStaffId: actor.staff?.id ?? null,
      requesterRole: actor.role,
      kind: req.kind,
      topic: req.topic,
      raisedAt: now,
      expiresAt: now + SCAN_HELP_LIFETIME_MS[req.kind],
      idempotencyKey: req.idempotencyKey,
      needsLevel,
    });
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const won = await helpByKey(db, orgId, mode, scanner.id, req.idempotencyKey);
    if (!won) throw error;
    return { request: helpOf(won), responders: 0 };
  }
  const row = await helpById(db, orgId, mode, id);
  if (!row) throw helpError('HELP_EXPIRED', 'The request is gone. Ask again.');
  ctx.log.info('scan.help.raised', { orgId, code: req.topic });
  const responders = await ringHelp(
    ctx,
    actor,
    { sessionId },
    {
      id,
      expiresAt: row.expires_at,
      level: row.level,
    },
  );
  // Never awaited: a slow push service must not hold the raise.
  ctx.waitUntil(pushHelp(ctx, { orgId, mode, sessionId, scannerId: scanner.id }, id));
  // The practice kit answers its own approvals; the check inside re-proves the session and the pass.
  if (mode === 'test' && row.kind === 'approval' && (await isPracticeMirror(ctx, orgId, sessionId)))
    ctx.waitUntil(respondAfterDelay(ctx, id, orgId, mode));
  const reachable = await reachableResponders(ctx, {
    orgId,
    mode,
    sessionId,
    requesterScannerId: scanner.id,
    requesterStaffId: actor.staff?.id ?? null,
    needs: row.needs,
    needsLevel,
  });
  return { request: helpOf(row), responders, needsLevel, reachable: reachable > 0 };
}
