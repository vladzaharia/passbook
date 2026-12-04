import type { Mode } from '../../../shared/contracts/common.ts';
import { baseUrl } from '../../platform/env.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { insertHandoff, revokeHandoff } from './repo-handoffs.ts';

/** A walk-in's link lives ten minutes (K-D8). */
export const HANDOFF_TTL_MS = 10 * 60_000;

export interface IssuedHandoff {
  id: string;
  /** The one-time token. It goes into the QR and nowhere else: only its hash is stored, and it is never logged. */
  token: string;
  url: string;
  expiresAt: number;
}

/**
 * Called by the walk-in when its handoff setting includes `qr`. The pass and kiosk must share the org and mode
 * (a trigger enforces it); an earlier open handoff of the same pass is revoked.
 */
export async function issueHandoff(
  ctx: ServiceContext,
  input: { orgId: string; mode: Mode; passId: string; scannerId: string },
): Promise<IssuedHandoff> {
  const now = ctx.clock.now();
  const token = ctx.ids.token();
  const id = ctx.ids.id();
  const expiresAt = now + HANDOFF_TTL_MS;
  await insertHandoff(ctx.env.DB, {
    id,
    tokenHash: await sha256Hex(token),
    orgId: input.orgId,
    mode: input.mode,
    passId: input.passId,
    scannerId: input.scannerId,
    createdAt: now,
    expiresAt,
  });
  ctx.log.info('kiosk.handoff.issued', { orgId: input.orgId, scannerId: input.scannerId, id });
  return { id, token, url: `${baseUrl(ctx.env)}/h/${token}`, expiresAt };
}

/** The kiosk's own handoff, in its org and mode, else 404. Repeats answer the same. */
export async function revokeKioskHandoff(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<void> {
  const scanner = actor.scanner;
  const found =
    scanner &&
    (await revokeHandoff(
      ctx.env.DB,
      { id, orgId: scanner.orgId, mode: scanner.mode, scannerId: scanner.id },
      ctx.clock.now(),
    ));
  if (!found) throw new NotFoundError('That link is not valid.', 'HANDOFF_NOT_FOUND');
}
