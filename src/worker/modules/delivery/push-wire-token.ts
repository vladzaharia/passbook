import type { ServiceContext } from '../../platform/service-context.ts';
import { openPushToken, PushTokenUnsealableError } from '../apple/push-token-seal.ts';
import type { DeviceTarget } from './repo-devices.ts';

/**
 * The token APNs gets for one group of registrations that share a stored value, or null when no
 * member's envelope opens: the group is skipped and the rest of the pass's devices are still pushed.
 */
export async function openGroupToken(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; identityId: string },
  stored: string,
  group: readonly DeviceTarget[],
): Promise<string | null> {
  for (const device of group) {
    try {
      return await openPushToken(
        ctx.env,
        device.deviceId,
        pass.identityId,
        device.pushSealPassId,
        stored,
        device.pushEnvelope,
      );
    } catch (error) {
      if (!(error instanceof PushTokenUnsealableError)) throw error;
    }
  }
  ctx.log.error('push.token_unsealable', {
    code: 'PUSH_TOKEN_UNSEALABLE',
    orgId: pass.orgId,
    passId: pass.id,
    devices: group.length,
  });
  return null;
}

/** Opens every stored-token group; the map is wire token to its devices, unopenable groups left out. */
export async function wireTokens(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; identityId: string },
  byToken: ReadonlyMap<string, DeviceTarget[]>,
): Promise<Map<string, DeviceTarget[]>> {
  const wireOf = new Map<string, DeviceTarget[]>();
  for (const [stored, group] of byToken) {
    const wire = await openGroupToken(ctx, pass, stored, group);
    if (wire !== null) wireOf.set(wire, [...(wireOf.get(wire) ?? []), ...group]);
  }
  return wireOf;
}
