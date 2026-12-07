import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { resolveBadgeRead } from './badge-resolve.ts';

/**
 * Whether a code names a pass with an active staff badge link in this org and mode. A probe: it spends
 * no rolling step, no Secure counter and no budget, and writes no audit row, so a pass read that turns
 * out to be a guest's is still whole for its own scan. A linked badge that is used, inactive or not
 * allowed to act still counts as a badge; badges off, or a code that is no badge, does not.
 */
export async function classifyBadgeCode(
  ctx: ServiceContext,
  actor: ScanActor,
  code: string,
  method: 'camera' | 'wedge' | 'nfc',
): Promise<boolean> {
  const policy = await readBadgePolicy(ctx, actor.orgId);
  // No `burnAs`: a read through this scope never consumes anything.
  const resolved = await resolveBadgeRead(
    ctx,
    {
      orgId: actor.orgId,
      mode: actor.mode,
      actorKey: `scanner:${actor.scanner?.id ?? ''}`,
      deviceRole: actor.scanner?.deviceRole ?? null,
    },
    { code, method },
    policy,
  );
  if (resolved.ok) return true;
  return (
    resolved.cause === 'rolling_used' ||
    resolved.cause === 'pass_inactive' ||
    resolved.cause === 'print_inactive'
  );
}
