import { describe, expect, it } from 'vitest';
import type { ScanReason } from '../../../shared/contracts/scan.ts';
import { ScanReasonSchema } from '../../../shared/contracts/scan-reasons.ts';
import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import type { ScanActor } from './actor.ts';
import { canOverride, deviceOfferKind, feedOfferKind, isOverridable } from './outcome.ts';

/** Today's matrix (SA 2.6, §20.6). The set a Manager can let through, by reason. */
const OFFERED: ScanReason[] = [
  'already_done',
  'cooldown',
  'not_yet_valid',
  'ended',
  'capacity_full',
  'still_inside',
  'not_inside',
  'zone_not_included',
  'outside_hours',
  'guest_expired',
  'guest_visits_used',
];
const manager = {
  principal: 'admin',
  role: 'manager',
  terminal: false,
  settings: {},
} as unknown as ScanActor;
const action = { kind: 'check_in', allowAgain: true } as unknown as ResolvedScanAction;

/** Device resolve (`outcome.ts`, real kind check): only a held scan carries the offer. */
const deviceOffers = (kind: string, reason: ScanReason) =>
  deviceOfferKind(kind) && canOverride(manager, reason, action, false, kind);
/** The live feed (`live.ts`, real kind check): a held or refused scan whose reason is in the set. */
const feedOffers = (kind: string, reason: ScanReason) =>
  feedOfferKind(kind) && isOverridable(reason);

describe('overridable matrix', () => {
  it.each(ScanReasonSchema.options)('%s', (reason) => {
    const listed = OFFERED.includes(reason);
    expect(isOverridable(reason)).toBe(listed);
    expect(deviceOffers('heads_up', reason)).toBe(listed);
    expect(feedOffers('heads_up', reason)).toBe(listed);
    expect(feedOffers('refused', reason)).toBe(listed);
    for (const kind of ['refused', 'ok', 'ready']) expect(deviceOffers(kind, reason)).toBe(false);
    expect(feedOffers('ok', reason)).toBe(false);
  });

  it('offers nothing without a reason', () => {
    expect(isOverridable(null)).toBe(false);
  });
});
