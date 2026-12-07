import { canonicalScreenInfo, type ScreenInfo } from '../../../shared/contracts/scan-screen.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { acceptedPasses } from '../kiosk/config-screen.ts';
import { kioskMediaOf } from '../kiosk/screen-ways.ts';
import type { ScanActor } from './guard.ts';

/**
 * `ScanSession.screenInfo`: what a customer or monitor screen may know about its door (Marquee G13).
 * The accepted pass types as the Lobby draws them; `rev` hashes the canonical text, so one door gives
 * one `rev`. `ways` stays empty until a screen has a fresh report of its devices' inputs (never guessed)
 * and `marks` until the art route (S1b) names shas. A failure leaves the field out, not the session.
 */
export async function screenInfoOf(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<(ScreenInfo & { liveCodeMark: boolean }) | undefined> {
  try {
    const { passes, more, liveCodeMark } = await acceptedPasses(ctx, actor);
    const body: Omit<ScreenInfo, 'rev'> & { liveCodeMark: boolean } = {
      media: kioskMediaOf({ hasPasses: passes.length > 0, nfcTags: false }),
      passes,
      more,
      ways: [],
      marks: [],
      liveCodeMark,
    };
    const rev = (await keyedDigest(ctx.env, 'scan.screen-rev.v1', canonicalScreenInfo(body))).slice(
      0,
      16,
    );
    return { rev, ...body };
  } catch (error) {
    ctx.log.error('scan.screen_info_failed', {
      orgId: actor.orgId,
      code: 'SCAN_SCREEN_INFO_FAILED',
      error,
    });
    return undefined;
  }
}
