import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { bump, read } from '../../platform/counters.ts';
import { AppError, ConflictError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hashJoinCode, normalizeJoinCode } from './join-code.ts';
import { claimSpare, insertDevice } from './join-code-device.ts';
import type { Paired } from './pairing.ts';
import type { NewCredential } from './pairing-token.ts';
import { findLiveJoinCode, spareScanners } from './repo-join-codes.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';
import { effectiveSessionSettings, resolveSessionScope } from './scanning-session-dto.ts';

const HOUR = 3_600_000;
/** Misses an hour per address prefix before even a valid code waits. */
export const JOIN_FAILS_PER_IP = 30;
/** Devices one org adds with codes in an hour. */
export const JOIN_PER_ORG = 120;
const JOIN_FLOOD = 500;

/** One answer for unknown, expired, revoked, other-org and paused-door codes. */
const invalid = () => new AppError('PAIRING_INVALID', 400, 'Code not valid. Ask for a new one.');

const failKey = (ip: string | null) => `scan:joinfail:${ip ?? 'unknown'}`;

async function recordMiss(ctx: ServiceContext, ip: string | null, window: number): Promise<void> {
  await bump(ctx.env.DB, failKey(ip), window);
  if ((await bump(ctx.env.DB, 'scan:joinfail:all', window)) === JOIN_FLOOD + 1)
    ctx.log.error('scan.join_flood', { code: 'SCAN_JOIN_FLOOD' });
}

/**
 * A device holding a live staff join code adds itself to that code's door and is paired in one step.
 * The code fixes the door and the mode; the request carries nothing else, so the device never sets
 * its type: a staff code gives a Scanner (`scan`, phone surface).
 */
export async function joinWithCode(
  ctx: ServiceContext,
  ip: string | null,
  agent: string | undefined,
  raw: string,
): Promise<Paired & { proposedType: 'scanner' }> {
  const now = ctx.clock.now();
  const window = now - (now % HOUR);
  const retry = Math.ceil((window + HOUR - now) / 1000);
  const db = ctx.env.DB;
  const code = normalizeJoinCode(raw);
  const hash = code ? await hashJoinCode(ctx.env, code) : null;
  const hit = hash ? await findLiveJoinCode(db, hash, now) : null;
  if (hit?.family !== 'staff') {
    // The lockout only gates guessing: a live code still opens when a shared network used up the misses.
    if ((await read(db, failKey(ip), window)) >= JOIN_FAILS_PER_IP)
      throw new RateLimitedError(retry);
    await recordMiss(ctx, ip, window);
    throw invalid();
  }
  const refuse = (error: AppError): never => {
    ctx.log.info('scan.join_code.refused', { orgId: hit.org_id, code: error.code });
    throw error;
  };
  if ((await bump(db, `scan:joinorg:${hit.org_id}`, window)) > JOIN_PER_ORG)
    return refuse(new RateLimitedError(retry));
  const session = await scanningSessionRow(db, null, hit.session_id);
  if (!session || session.org_id !== hit.org_id || session.mode !== hit.mode)
    return refuse(invalid());
  const scope = await resolveSessionScope(ctx, session);
  const parentSettings = effectiveSessionSettings(session);
  if (!scope.valid || !parentSettings)
    return refuse(
      new ConflictError(
        'This door needs a correction. Ask a manager.',
        'SCANNING_SESSION_SCOPE_INVALID',
      ),
    );
  // No template links ride a join, so a restricted door fails closed.
  const settings = JSON.stringify(
    ScannerSettingsSchema.parse({
      ...parentSettings,
      ...(scope.restricted ? { acceptAllTemplates: false } : {}),
    }),
  );
  const door = { hit, session, settings, ip, agent };
  const result = (id: string, done: NewCredential) => ({
    scannerId: id,
    token: done.token,
    csrfSecret: done.csrfSecret ?? '',
    expiresAt: done.expiresAt,
    proposedType: 'scanner' as const,
  });
  try {
    // A door's unpaired Scanner row is paired before any new one is made, so a full plan still joins.
    for (const spare of await spareScanners(
      db,
      session.org_id,
      session.mode,
      session.id,
      ctx.clock.now(),
      3,
    )) {
      const claimed = await claimSpare(ctx, door, spare);
      if (claimed) return result(spare, claimed);
    }
    const target = ctx.ids.id();
    return result(target, await insertDevice(ctx, door, target));
  } catch (error) {
    if (error instanceof AppError && error.code === 'GRANT_JOIN_CODE_NONE')
      return refuse(invalid());
    throw error;
  }
}
