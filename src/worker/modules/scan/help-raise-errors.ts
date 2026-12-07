import {
  SCAN_HELP_ERROR_STATUS,
  type ScanHelpErrorCode,
} from '../../../shared/contracts/scan-help.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { scanHub } from './live.ts';

/** A help refusal with its contract status. */
export const helpError = (code: ScanHelpErrorCode, message: string): AppError =>
  new AppError(code, SCAN_HELP_ERROR_STATUS[code], message);

/** A hub that cannot be reached is a device that was not reached; the row stays the truth. */
export async function ringHelp(
  ctx: ServiceContext,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  to: { scannerId: string } | { sessionId: string },
  help:
    | { id: string; expiresAt: number; level: string }
    | { id: string; state: string }
    | { id: string; noteId: string },
): Promise<number> {
  try {
    return await scanHub(ctx, actor.orgId, actor.mode).toDevice(
      { orgId: actor.orgId, mode: actor.mode, ...to, now: ctx.clock.now() },
      { help },
      false,
    );
  } catch {
    ctx.log.warn('scan.help.ring_failed', { orgId: actor.orgId, code: 'SCAN_HELP_RING_FAILED' });
    return 0;
  }
}
