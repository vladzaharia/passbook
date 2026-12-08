import { KEY_TRANSPORTS, transportAllows } from '../../../shared/contracts/reader-bridge.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { refuseRelay } from './program-relay.ts';
import { reportedSources } from './repo-keying-sources.ts';
import { keyTransportOf, TAG_CAPS_STALE_MS } from './tag-device-caps.ts';
import { blankKeyingOn } from './tag-keying-create.ts';

/**
 * What a device must still hold for a `key` job at every step: the kill switch on, a fresh report with a keying
 * source, and a transport in the key set (never Bluetooth). Each refusal reads as the relay refusal.
 */
export async function keyDeviceFence(
  ctx: ServiceContext,
  actor: { orgId: string; mode: 'live' | 'test' },
  orgId: string,
  scannerId: string,
  transport: string | null | undefined,
): Promise<void> {
  if (!blankKeyingOn(ctx)) throw refuseRelay(ctx, orgId, 'keying_off');
  if (!transport || !(KEY_TRANSPORTS as readonly string[]).includes(transport))
    throw refuseRelay(ctx, orgId, 'transport');
  const sources = await reportedSources(
    ctx.env.DB,
    orgId,
    actor.mode,
    scannerId,
    ctx.clock.now() - TAG_CAPS_STALE_MS,
  );
  const fits = sources.some(
    (s) =>
      s.program &&
      s.holdVerified &&
      s.keying === true &&
      transportAllows('key', keyTransportOf(s)) &&
      keyTransportOf(s) === transport,
  );
  if (!fits) throw refuseRelay(ctx, orgId, 'keying');
}
