/**
 * Which bundle stands behind a check-in. The door's auto flow acts at once and the act answer carries
 * only a flag, `inBundle` (the act path is held to its round-trip budget), so after an ok verdict for
 * a flagged pass the door asks `resolve` for the same pass; every other scan costs nothing more. The answer arrives as a `bundle` event: the card gets its group
 * row, the dock its "Check in N more", and the verdict waits for the tap. Like the assign loop's
 * events, these sit beside the frozen `types.ts`.
 */
import type { ScanInput } from '../input/types.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { MachineEvent } from './access-events.ts';
import { groupAction } from './group-view.ts';
import type { MachineState, Out } from './internal.ts';
import { out, same } from './internal.ts';
import { withoutReceipt } from './outcome.ts';
import { GROUP_HOLD } from './present.ts';
import type { Cmd, ScanOutcome } from './types.ts';
import { hasVisitOffer } from './visit-offer.ts';

export type BundleEvent = {
  type: 'bundle';
  scanId: string;
  bundle: NonNullable<ScanOutcome['bundle']>;
};
export type BundleCmd = { c: 'bundle'; key: string; scanId: string; input: ScanInput };

export const isBundleEvent = (event: MachineEvent): event is BundleEvent => event.type === 'bundle';
export const isBundleCmd = (cmd: Cmd): cmd is Cmd & BundleCmd =>
  (cmd as { c: string }).c === 'bundle';
export const bundleCmd = (cmd: BundleCmd): Cmd => cmd as unknown as Cmd;

/** An ok door verdict for a pass the server says is in a bundle, whose members it has not shown. */
export const wantsPeek = (s: MachineState, o: ScanOutcome): boolean =>
  s.posture === 'door' &&
  s.online &&
  o.kind === 'ok' &&
  o.inBundle === true &&
  !o.local &&
  !o.bundle &&
  !o.group &&
  o.scanId !== null;

/**
 * The bundle arrived. For the verdict on screen: show it, and hold the verdict while people are left.
 * For a scan already closed or replaced: attach it to its recent row, never reopening a verdict.
 */
export function bundleKnown(s: MachineState, ev: BundleEvent, now: number): Out {
  const l = s.loop;
  const attach = (outcome: ScanOutcome | null): MachineState['recent'] =>
    s.recent.map((r) =>
      r.scanId === ev.scanId && !r.outcome.bundle
        ? { ...r, outcome: outcome ?? { ...r.outcome, bundle: ev.bundle } }
        : r,
    );
  if (l.s !== 'verdict' || l.outcome.scanId !== ev.scanId) {
    const recent = attach(null);
    return recent.some((r, i) => r !== s.recent[i]) ? out({ ...s, recent }) : same(s);
  }
  if (l.outcome.bundle) return same(s);
  const outcome = { ...l.outcome, bundle: ev.bundle };
  const wait = groupAction(outcome) && l.closeAt !== null;
  // No one left to check in: the hold the peek stretched goes back to the plain one.
  const closeAt = wait
    ? Math.max(l.closeAt ?? 0, now + GROUP_HOLD)
    : l.closeAt === null || hasVisitOffer(outcome)
      ? l.closeAt
      : Math.max(l.since + SCAN_TIMING.OK_HOLD, Math.min(l.closeAt, now));
  return out({
    ...s,
    loop: { ...l, outcome, closeAt },
    recent: attach(withoutReceipt(outcome)),
  });
}

/**
 * Check in more answers as the first pass it made. The card should still be about the person scanned:
 * their display and card come from the verdict the group was started from, the newest scan.
 */
export function leadOf(s: MachineState, o: ScanOutcome): ScanOutcome {
  const lead = s.recent[0]?.outcome;
  if (!o.group || !lead?.bundle || !lead.display) return o;
  return { ...o, display: lead.display, template: lead.template ?? o.template, card: lead.card };
}
