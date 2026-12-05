import { PERSONAS, PRACTICE_MANAGER_PIN } from '../../../shared/staff-training/personas.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { kitByMirror } from './repo-practice.ts';
import { insertPracticeManager, practiceManagerRow } from './repo-practice-sam.ts';
import { hashPin } from './staff-pin-hash.ts';

/** Sam Practice as the commit fences read a manager: the id, and the epoch the row stands at. */
export interface PracticeManager {
  id: string;
  role: 'manager';
  authEpoch: number;
}

const PRACTICE_PIN_DIGITS = PRACTICE_MANAGER_PIN.replace(/\D/g, '');
const digitsOf = (pin: string) => pin.replace(/\D/g, '');

/**
 * The org's practice manager, made on first use. It is a real manager row so every approval fence
 * (redeem, commit, audit) reads it like any approver, but its PIN hash is of a random secret that is
 * thrown away: no PIN signs it in, no roster or PIN-only lookup names it, and Live lists leave it out.
 */
export async function ensurePracticeManager(
  ctx: ServiceContext,
  orgId: string,
): Promise<PracticeManager> {
  const db = ctx.env.DB;
  const found = await practiceManagerRow(db, orgId);
  if (found) return { id: found.id, role: 'manager', authEpoch: found.auth_epoch };
  const id = ctx.ids.id();
  const pinHash = await hashPin(ctx.env, id, ctx.ids.token());
  const now = ctx.clock.now();
  const sam = PERSONAS.sam.name ?? 'Sam Practice';
  const names = [sam, `${sam} (practice)`];
  // The insert is a no-op on a clash: the one-per-org index (a concurrent first make) or the name of a real person.
  for (const name of names) {
    await insertPracticeManager(db, {
      id,
      orgId,
      name,
      pinHash,
      pinMacVersion: macKeyVersion(ctx.env),
      now,
    });
    const made = await practiceManagerRow(db, orgId);
    if (made) {
      if (made.id === id) ctx.log.info('scan.practice_manager_made', { orgId });
      return { id: made.id, role: 'manager', authEpoch: made.auth_epoch };
    }
  }
  throw new AppError('PRACTICE_MANAGER_UNAVAILABLE', 409, 'Practice is not ready. Try again.');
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
  scope: { orgId: string; mode: string; sessionId: string | null },
  pin: string,
): Promise<PracticeManager | null> {
  if (scope.mode !== 'test' || !scope.sessionId) return null;
  if (!(await safeEqual(digitsOf(pin), PRACTICE_PIN_DIGITS))) return null;
  if (!(await isPracticeMirror(ctx, scope.orgId, scope.sessionId))) return null;
  return ensurePracticeManager(ctx, scope.orgId);
}

/** The practice PIN as an approver for the device's own scope. */
export const practicePinFor = (ctx: ServiceContext, actor: ScanActor, pin: string) =>
  practicePinApprover(
    ctx,
    { orgId: actor.orgId, mode: actor.mode, sessionId: scopeSessionId(actor) },
    pin,
  );
