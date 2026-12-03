import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { type IssuedHandoff, issueHandoff } from './handoff.ts';
import { notifyHost } from './host-notice.ts';
import { kioskSettingsOf } from './lookup-gate.ts';

/** K7a: the guest's QR link, when the kiosk's walk-in handoff includes `qr`. A replay reissues it: only the hash is stored. */
export async function issueWalkInHandoff(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  _replay: boolean,
): Promise<IssuedHandoff | null> {
  const handoff = kioskSettingsOf(actor)?.walkIn?.handoff;
  if (!actor.scanner || (handoff !== 'qr' && handoff !== 'both')) return null;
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
