import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { AppError } from '../../platform/errors.ts';
import { noteRefusalOf } from '../kiosk/network-refusal.ts';
import { CACHE_CAUSED, isFinalRefusal } from './act-fast-denial.ts';

/** Re-runs a request's guard from a fresh read; registered only when the guard was served from the cache. */
const redos = new WeakMap<Context<AppBindings>, () => Promise<void>>();
export const registerGuardRedo = (c: Context<AppBindings>, redo: () => Promise<void>): void =>
  void redos.set(c, redo);

/**
 * A cached guard can only be stale: the claim grant refuses what moved, for causes the cache holds (staff and actor denials are final) and only before the action's read or claim grant held (after it, a refusal is a race the fresh guard would not see). The first such refusal evicts
 * the entry, runs the guard again from a fresh read (which refuses exactly as a miss would) and runs
 * the action once more with the same idempotency key. The action's own fast-path fallback
 * (`FastClaimDenied`) lives inside `run`, so the total stays one guard re-run times one fallback.
 */
export async function retryOnStaleGuard<T>(
  c: Context<AppBindings>,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const redo = redos.get(c);
    if (
      !redo ||
      !(error instanceof AppError) ||
      !CACHE_CAUSED.has(error.code) ||
      isFinalRefusal(error)
    )
      throw error;
    redos.delete(c);
    try {
      await redo();
    } catch (refused) {
      // The fresh guard refuses as a miss would: a kiosk's network refusal still records its event.
      noteRefusalOf(c, refused);
      throw refused;
    }
    return run();
  }
}

/**
 * The type fence reads the stored type from the guard's reads, which a grant-path hit may serve stale for
 * up to its ttl. A fence refusal from a hit runs the guard once more from a fresh read, which answers as a miss would.
 */
export async function guardWithStaleFence(
  c: Context<AppBindings>,
  guard: () => Promise<void>,
): Promise<void> {
  try {
    await guard();
  } catch (error) {
    const redo = redos.get(c);
    if (!redo || !(error instanceof AppError) || error.code !== 'DEVICE_TYPE_CHANGED') throw error;
    redos.delete(c);
    await redo();
  }
}
