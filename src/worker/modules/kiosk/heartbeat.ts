import type { z } from 'zod';
import type {
  KioskHeartbeatResultSchema,
  KioskHeartbeatSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { typeView } from '../../../shared/scan-device-types.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { AppError } from '../../platform/errors.ts';
import { ipRatePrefix } from '../../platform/ip.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { scannerEpochsOf } from '../scan/repo-device.ts';
import { pausedAtOf } from '../scan/repo-device-pause.ts';
import { markApplied } from '../scan/repo-device-type.ts';
import { upsertKioskStatus } from './repo-status-write.ts';
import { kioskBeat } from './status-events.ts';

type Heartbeat = z.infer<typeof KioskHeartbeatSchema>;
type HeartbeatResult = z.infer<typeof KioskHeartbeatResultSchema>;

/**
 * The kiosk reports itself and learns whether to reload or stop. It answers while paused, and it is a
 * guest call: it never touches a staff binding. `applied` answers the latest type change.
 */
export async function kioskHeartbeat(
  ctx: ServiceContext,
  actor: ScanActor,
  body: Heartbeat,
  ip: string | undefined,
): Promise<HeartbeatResult> {
  const scanner = actor.scanner;
  if (!scanner) throw new AppError('KIOSK_ONLY', 403, 'This is for a kiosk.');
  const now = ctx.clock.now();
  await upsertKioskStatus(ctx.env.DB, scanner, {
    screen: body.screen,
    batteryPct: body.battery?.pct ?? null,
    charging: body.battery?.charging ?? null,
    camera: body.camera,
    nfcReader: body.nfcReader ? JSON.stringify({ ...body.nfcReader, reportedAt: now }) : null,
    ipPrefix: ipRatePrefix(ip),
    at: now,
  });
  if (body.applied) await markApplied(ctx.env.DB, scanner, body.applied, now);
  await kioskBeat(ctx, { scannerId: scanner.id, orgId: scanner.orgId, mode: scanner.mode });
  const [paused, entitlements] = await Promise.all([
    pausedAtOf(ctx.env.DB, scanner.orgId, scanner.mode, scanner.id),
    entitlementsOf(ctx, scanner.orgId),
  ]);
  return {
    configEpoch: scannerEpochsOf(scanner).config,
    paused: paused !== null,
    type: 'kiosk',
    view: typeView('kiosk', entitlements, scanner.mode),
  };
}
