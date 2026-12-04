import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { HANDOFF_TTL_MS, type IssuedHandoff, issueHandoff } from './handoff.ts';
import { notifyHost } from './host-notice.ts';
import { kioskSettingsOf } from './lookup-gate.ts';
import { mayReissue } from './repo-handoffs.ts';

/** K7a: the guest's QR link, when the kiosk's walk-in handoff includes `qr`. A replay reissues it (only the hash is stored) while a retry is plausible: active pass, inside the link window, never opened. */
export async function issueWalkInHandoff(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  replay: boolean,
): Promise<IssuedHandoff | null> {
  const handoff = kioskSettingsOf(actor)?.walkIn?.handoff;
  if (!actor.scanner || (handoff !== 'qr' && handoff !== 'both')) return null;
  const since = ctx.clock.now() - HANDOFF_TTL_MS;
  if (replay && !(await mayReissue(ctx.env.DB, actor, passId, since))) return null;
  return issueHandoff(ctx, {
    orgId: actor.orgId,
    mode: actor.mode,
    passId,
    scannerId: actor.scanner.id,
  });
}

/** K7b: mails the picked host. True when queued; null when there is nobody to tell. */
export async function noticeWalkInHost(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  hostId?: string,
): Promise<boolean | null> {
  if (!actor.scanner || !hostId) return null;
  const sent = await notifyHost(ctx, {
    orgId: actor.orgId,
    mode: actor.mode,
    passId,
    scannerId: actor.scanner.id,
    hostId,
  });
  return sent ? sent.notified : null;
}
