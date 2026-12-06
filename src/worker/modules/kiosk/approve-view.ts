import type { z } from 'zod';
import type { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { firstNameOf, lastNameOf } from './lookup-keys.ts';
import { earlierCheckInAt, passTypeName } from './repo-approve.ts';
import type { KioskPassRow } from './repo-lookup.ts';
import type { LastRefusal } from './repo-staff-menu.ts';

type View = z.infer<typeof KioskViewSchema>;
type Approval = NonNullable<View['approval']>;
type Guest = NonNullable<Approval['guest']>;

const initialOf = (value: string) => [...value.trim()][0]?.toUpperCase() ?? '';

/** First name and last initial, the one name form an approval sheet shows. */
export function shortName(first: string, last: string): string {
  const initial = initialOf(last);
  const given = first.replace(/\s+/g, ' ').trim().slice(0, 24);
  return (initial && initial !== initialOf(given) ? `${given} ${initial}.` : given) || 'Guest';
}

/** "Jamie Kowalski" is "Jamie K."; a one-word name stays as it is. */
export function staffShortName(name: string): string {
  const words = name.trim().split(/\s+/);
  return shortName(words[0] ?? '', words.length > 1 ? (words.at(-1) ?? '') : '');
}

const dayKey = (at: number, zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(at));

/**
 * What the sheet shows of the guest and why they were refused: cut to the least revealing form
 * (first name and last initial, pass type, one fixed reason). `at` is the earlier check-in and only for
 * `already_done` and `still_inside`, only if it was today in the org's time zone.
 */
export async function guestOf(
  ctx: ServiceContext,
  actor: ScanActor,
  pass: KioskPassRow | undefined,
  refusal: LastRefusal,
): Promise<Guest> {
  const reason = refusal.reason === 'capacity_full' ? 'full' : refusal.reason;
  const db = ctx.env.DB;
  const passType = (await passTypeName(db, actor.orgId, refusal.passId)) ?? 'Pass';
  let at: number | undefined;
  if (reason === 'already_done' || reason === 'still_inside') {
    const earlier = await earlierCheckInAt(db, actor.orgId, actor.mode, refusal.passId, refusal.at);
    const zone = await readOrgTimeZone(db, actor.orgId);
    if (earlier !== null && dayKey(earlier, zone) === dayKey(ctx.clock.now(), zone)) at = earlier;
  }
  return {
    name: shortName(
      firstNameOf(pass?.personalization ?? null) ?? 'Guest',
      lastNameOf(pass?.personalization ?? null) ?? '',
    ),
    passType: passType.slice(0, 40),
    reason: reason as Guest['reason'],
    ...(at === undefined ? {} : { at }),
  };
}
