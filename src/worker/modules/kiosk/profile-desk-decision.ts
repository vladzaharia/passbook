import type { DeskResolve } from '../../../shared/contracts/scan-profile-desk.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveDeskCase } from '../people/desk-resolve.ts';
import type { ScanActor } from '../scan/actor.ts';
import { kioskDeskCase } from './profile-desk-case.ts';

export async function resolveKioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: DeskResolve,
) {
  const kiosk = await kioskDeskCase(ctx, actor, input.caseId);
  return resolveDeskCase(ctx, actor, input, kiosk);
}
