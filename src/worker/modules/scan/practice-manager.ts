import { PRACTICE_MANAGER_PIN } from '../../../shared/staff-training/personas.ts';
import { AppError } from '../../platform/errors.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { kitByMirror } from './repo-practice.ts';
import { isPracticePass, practiceManagerRow } from './repo-practice-sam.ts';
import { staffUsableIn } from './staff-usable.ts';

/** Sam Practice as the commit fences read a manager: the id, and the epoch the row stands at. */
export interface PracticeManager {
  id: string;
  role: 'manager';
  authEpoch: number;
}

const PRACTICE_PIN_DIGITS = PRACTICE_MANAGER_PIN.replace(/\D/g, '');
const digitsOf = (pin: string) => pin.replace(/\D/g, '');

/**
 * The org's practice manager, made by a console kit sync (`practice-manager-make.ts`), never here. It is
 * a real manager row so every approval fence (redeem, commit, audit) reads it like any approver, but its
 * PIN hash is of a random secret that is thrown away: no PIN signs it in, no roster or PIN-only lookup
 * names it, and Live lists leave it out. This only reads: a missing row is a stable refusal.
 */
export async function findPracticeManager(
  ctx: ServiceContext,
  orgId: string,
): Promise<PracticeManager> {
  const found = await practiceManagerRow(ctx.env.DB, orgId);
  if (!found) {
    ctx.log.warn('scan.practice_manager_missing', { orgId, code: 'PRACTICE_MANAGER_UNAVAILABLE' });
    throw new AppError(
      'PRACTICE_MANAGER_UNAVAILABLE',
      409,
      'Practice is not ready. Sync the practice kit in the Console, then try again.',
    );
  }
  return { id: found.id, role: 'manager', authEpoch: found.auth_epoch };
}

/** Whether a session is a practice mirror: the Test session of a kit in this org. */
export async function isPracticeMirror(
  ctx: ServiceContext,
  orgId: string,
  sessionId: string,
): Promise<boolean> {
  return (await kitByMirror(ctx.env.DB, orgId, sessionId)) !== null;
}

/**
 * The practice PIN (`246 810`) is Sam's only on a Test device in a practice mirror. Anywhere else, and
 * for any other digits, this returns null and the caller goes on to the real PIN check unchanged.
 * It reads no real PIN, writes no counter and never throws, so it neither reveals nor weakens one.
 */
export async function practicePinApprover(
  ctx: ServiceContext,
  scope: { orgId: string; mode: string; sessionId: string | null; passId?: string },
  pin: string,
): Promise<PracticeManager | null> {
  if (staffUsableIn(scope.mode) !== 'test' || !scope.sessionId) return null;
  if (!(await safeEqual(digitsOf(pin), PRACTICE_PIN_DIGITS))) return null;
  const kit = await kitByMirror(ctx.env.DB, scope.orgId, scope.sessionId);
  if (!kit) return null;
  // Only a practice pass of that kit: a real pass in a mirror session is not Sam's to approve.
  if (
    scope.passId &&
    !(await isPracticePass(ctx.env.DB, scope.orgId, kit.live_session_id, scope.passId))
  )
    return null;
  return findPracticeManager(ctx, scope.orgId);
}

/** The practice PIN as an approver for the device's own scope. */
export const practicePinFor = (
  ctx: ServiceContext,
  actor: ScanActor,
  pin: string,
  passId: string,
) =>
  practicePinApprover(
    ctx,
    { orgId: actor.orgId, mode: actor.mode, sessionId: scopeSessionId(actor), passId },
    pin,
  );
