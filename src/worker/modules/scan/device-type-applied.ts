import type { AppliedType } from '../../../shared/contracts/scan-device-type.ts';
import { grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import {
  addApplied,
  addRefused,
  epochReached,
  latestChange,
  stillLatest,
} from './repo-device-type.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';

const STALE = 'TYPE_CHANGE_STALE';

/** An answer fenced on a change that moved on since the read is not an error: it is simply old. */
async function commitFor(
  ctx: ServiceContext,
  actor: ScanActor,
  fence: Check[],
  write: (g: ReturnType<typeof grant>, scannerId: string) => void,
): Promise<void> {
  const scanner = actor.scanner;
  if (!scanner) return;
  const g = grant(ctx, {
    purpose: 'org_mode.scan.device.type_applied',
    principal: scanPrincipal(actor),
    checks: [...scanActorChecks(actor, { now: ctx.clock.now() }), ...fence],
    target: scanner.id,
    codes: { lineage: STALE },
    tables: ['scanner_type_changes'],
  });
  write(g, scanner.id);
  try {
    await g.commit();
  } catch (error) {
    if (error instanceof AppError && error.code === STALE) return;
    throw await scannerRefusal(ctx, actor, error);
  }
}

/** The device answers its newest type change (see `addApplied`). */
export async function recordApplied(
  ctx: ServiceContext,
  actor: ScanActor,
  applied: AppliedType,
): Promise<void> {
  if (!actor.scanner) return;
  const change = await latestChange(ctx.env.DB, actor.scanner);
  if (!change || change.applied_at !== null) return;
  await commitFor(
    ctx,
    actor,
    [stillLatest(actor.scanner.id, change), epochReached(actor.scanner.id, applied.configEpoch)],
    (g, id) => addApplied(g, id, change, applied, ctx.clock.now()),
  );
}

/** A queued read of `changeId` was refused for crossing it. */
export async function recordRefused(
  ctx: ServiceContext,
  actor: ScanActor,
  changeId: string,
): Promise<void> {
  await commitFor(ctx, actor, [], (g, id) => addRefused(g, id, changeId));
}
