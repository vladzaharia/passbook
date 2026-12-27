import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest } from '../scan/profile-scanner.ts';
import { scanEpochsOf, setScanEpochs } from '../scan/scan-epochs.ts';
import { kioskManagerProof } from './profile-manager-proof.ts';
import { kioskAttemptAction } from './repo-profile-attempt.ts';

const missing = () => new NotFoundError('This review is unavailable.', 'PROFILE_DESK_UNAVAILABLE');

/** Reconstructs only the guest actor's digest, without changing the real manager actor. */
export async function guestDigest(actor: ScanActor) {
  if (!actor.scanner) throw new ForbiddenError();
  const epochs = scanEpochsOf(actor);
  if (!epochs?.scanner || !epochs.session) throw new ForbiddenError();
  const guestEpochs = { scanner: epochs.scanner, session: epochs.session, events: epochs.events };
  const guest: ScanActor = {
    ...actor,
    staff: null,
    scanner: { ...actor.scanner, staffId: null, staffSince: null },
  };
  setScanEpochs(guest, guestEpochs);
  return profileActorDigest(guest);
}

/** A named manager can learn only the canonical action for one current private kiosk attempt. */
export async function kioskProfileAttemptAction(
  ctx: ServiceContext,
  actor: ScanActor,
  attemptId: string,
) {
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw missing();
  const manager = await kioskManagerProof(ctx, actor);
  const digest = await guestDigest(actor);
  const row = await kioskAttemptAction(ctx, actor, manager, attemptId, digest);
  if (!row || row.actionId === 'auto') throw missing();
  return { actionId: row.actionId };
}
