import type { ScanActor } from './actor.ts';

/**
 * The actor a queued read replays under. A door-side accepted-codes set (the scanner's or the event's) that
 * was edited after the read was made did not bind the door then: the read is judged without it, so a later
 * narrowing never refuses what the door took. The pass, template and org layers still apply. With no such
 * set, or none edited since, the actor is returned unchanged.
 */
export function replayActorAt(actor: ScanActor, clientTs: number): ScanActor {
  const eventSet = actor.event?.acceptedCodes != null && actor.event.updatedAt > clientTs;
  const scannerSet =
    actor.settings.checkIn?.acceptedCodes !== undefined &&
    (actor.scanner?.updatedAt ?? 0) > clientTs;
  if (!eventSet && !scannerSet) return actor;
  const { acceptedCodes: _scanner, ...checkIn } = actor.settings.checkIn ?? {};
  return {
    ...actor,
    event: eventSet && actor.event ? { ...actor.event, acceptedCodes: null } : actor.event,
    settings: scannerSet ? { ...actor.settings, checkIn } : actor.settings,
  };
}
