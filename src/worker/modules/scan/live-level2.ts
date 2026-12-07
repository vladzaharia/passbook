import { plausibleName } from '../../../passkit/template/scan-display/render-header.ts';
import type { LiveCodeOutcome } from '../../../shared/contracts/accepted-codes.ts';
import {
  downgradeCustomerView,
  type ScanCustomerView,
} from '../../../shared/contracts/scan-customer.ts';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import type { LiveRecipient } from './live-auth.ts';
import type { LiveRingRow } from './live-ring.ts';
import { type BandSlot, resolveVerdict, type VerdictLayers } from './verdict-resolve.ts';

/** What a customer view reads of its screen: the acting actor's settings, the session's words and the level the client draws. */
export type CustomerAudience = Pick<LiveRecipient, 'actor' | 'customer'> & {
  attachment: Pick<LiveRecipient['attachment'], 'level'>;
};

/** Heads-up reasons a staff member decides at the desk (already in, re-entry): they read as `hold`, not as a refusal. */
const HOLD_REASONS: readonly string[] = ['already_done', 'still_inside'];

/**
 * The LiveCode cue's one source: only a door-verified LiveCode sets it. Offline (`unverified`), another
 * kind (`other`) and a pass without LiveCode never do; the render still drops it on a refusal or hold.
 */
export const liveCodeCue = (liveCode: LiveCodeOutcome | undefined): { liveCode?: true } =>
  liveCode === 'verified' ? { liveCode: true } : {};

/** The longest a verdict stays up on this screen: its `dwell` words over the defaults, whichever is longer. Past it a replayed row has nothing left to say. */
export function longestHoldMs(recipient: CustomerAudience): number {
  const { dwell } = customerDisplayDefaults();
  const own = recipient.actor.settings.display?.customer?.dwell;
  return Math.max(own?.okMs ?? dwell.okMs ?? 0, own?.seeDeskMs ?? dwell.seeDeskMs ?? 0);
}

/** A level 1 screen has no `hold`: it keeps the refusal's body and word, so no reason reaches an old client. */
export const isHold = (recipient: CustomerAudience, row: LiveRingRow['row']): boolean =>
  (recipient.attachment.level ?? 1) >= 2 &&
  row.kind === 'heads_up' &&
  row.reason != null &&
  HOLD_REASONS.includes(row.reason);

/** The first name the band may greet, only for a pass the screen is still allowed to name. */
function firstNameOf(recipient: CustomerAudience, entry: LiveRingRow, visible: boolean) {
  const full = entry.row.holder;
  if (!visible || recipient.customer.greet === false || !full || !plausibleName(full, 3))
    return null;
  return full.split(' ')[0]?.slice(0, 24) || null;
}

/** The words this screen resolves from: the pass's template (only while visible), the device, the session. */
export function verdictLayersOf(
  recipient: CustomerAudience,
  entry: LiveRingRow,
  visible: boolean,
): VerdictLayers {
  return {
    ...(visible && entry.verdict ? { template: entry.verdict } : {}),
    device: [recipient.actor.settings.display?.customer?.verdict],
    session: recipient.customer,
  };
}

/** The word the band says for a state. */
export function bandWord(
  recipient: CustomerAudience,
  entry: LiveRingRow,
  visible: boolean,
  slot: BandSlot,
): string {
  const name = slot === 'in' ? firstNameOf(recipient, entry, visible) : null;
  return resolveVerdict(verdictLayersOf(recipient, entry, visible), slot, name);
}

/** "Good until 1:07 PM" the same day, "Good until Dec 31" after, in the org's zone; absent once past or beyond 24 characters. */
export function untilOf(validUntil: number | null, at: number, timeZone: string): string | null {
  if (validUntil === null || validUntil <= at) return null;
  const format = (options: Intl.DateTimeFormatOptions, zone: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options });
  let zone = timeZone;
  try {
    format({}, zone);
  } catch {
    zone = DEFAULT_TIME_ZONE;
  }
  const day = (ms: number) =>
    format({ year: 'numeric', month: 'numeric', day: 'numeric' }, zone).format(ms);
  const when =
    day(validUntil) === day(at)
      ? format({ hour: 'numeric', minute: '2-digit' }, zone).format(validUntil)
      : format({ month: 'short', day: 'numeric' }, zone).format(validUntil);
  const text = CUSTOMER_COPY.goodUntil.replace('{when}', when.replace(/\s+/g, ' '));
  return text.length <= 24 ? text : null;
}

/**
 * The level-2 fields of a view (Marquee G13), all gated on a visible pass like the greeting. A hold or
 * a refusal carries none; `liveCode` is only a verified outcome's.
 */
export function levelTwoOf(
  recipient: CustomerAudience,
  entry: LiveRingRow,
  visible: boolean,
  screen: ScanCustomerView['screen'],
): Partial<ScanCustomerView> {
  if (!visible || screen === 'see_desk' || screen === 'hold') return {};
  const { row, receipt } = entry;
  const ok = screen === 'ok';
  const until = ok ? untilOf(entry.validUntil, row.at, recipient.actor.timeZone) : null;
  return {
    ...(entry.liveCode ? { liveCode: true as const } : {}),
    ...(row.direction ? { direction: row.direction } : {}),
    ...(ok && receipt?.partial ? { partial: true as const } : {}),
    ...(receipt?.progress ? { progress: receipt.progress } : {}),
    ...(until ? { until } : {}),
  };
}

/** The body for the level the screen said in its hello: absent is 1, which drops every level-2 key. */
export function forLevel(recipient: CustomerAudience, view: ScanCustomerView): ScanCustomerView {
  return downgradeCustomerView(view, recipient.attachment.level);
}
