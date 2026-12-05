import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { BadgeOnboardingSchema } from '../../../shared/contracts/scan-badges.ts';
import {
  activeBadgeFactsOfPage,
  activeBadgesOf,
  type BadgeAuditRow,
  type BadgeFacts,
  badgeAuditRows,
  badgeAuditRowsOfPage,
  badgeFacts,
} from './repo-badge-onboarding.ts';
import type { StaffPage } from './repo-staff-page.ts';

/** D1 binds at most 100 values a statement. */
const SLICE = 40;

type BadgeOnboarding = z.infer<typeof BadgeOnboardingSchema>;
type BadgeState = BadgeOnboarding['state'];

/** Worst-first, for a person with several badges in one mode. */
const PERSON_ORDER: BadgeState[] = [
  'review',
  'ready',
  'pin_set',
  'claimed',
  'code_expired',
  'invited',
];

function stateOf(f: BadgeFacts, review: boolean, now: number): BadgeState {
  if (review) return 'review';
  const inWallet = f.devices > 0 || f.google;
  if (f.pinSetAt !== null) return inWallet ? 'ready' : 'pin_set';
  if (f.claimed) return 'claimed';
  return f.hasCode && (f.setupExpiresAt ?? 0) > now ? 'invited' : 'code_expired';
}

function reviewOf(badgeId: string, staffId: string, rows: BadgeAuditRow[]): boolean {
  let notMe = -1;
  let closed = -1;
  for (const r of rows) {
    if (r.action === 'scan_staff.badge_pin_not_me' && r.badgeId === badgeId)
      notMe = Math.max(notMe, r.at);
    if (r.action === 'scan_staff.badge_review_dismiss' && r.badgeId === badgeId)
      closed = Math.max(closed, r.at);
    if (r.action === 'scan_staff.badge_pin_reset' && r.staffId === staffId)
      closed = Math.max(closed, r.at);
  }
  return notMe >= 0 && notMe > closed;
}

/**
 * Derived onboarding state of these links in this org and mode (design section 4, "derived, not stored").
 * One batched read of the facts and one of the audit rows. A link of another org or mode, or an ended one,
 * is absent from the result.
 */
export async function badgeOnboardingState(
  db: D1Database,
  orgId: string,
  mode: Mode,
  badgeIds: readonly string[],
  now: number,
): Promise<Map<string, BadgeOnboarding>> {
  const out = new Map<string, BadgeOnboarding>();
  if (badgeIds.length > SLICE) {
    for (let i = 0; i < badgeIds.length; i += SLICE)
      for (const [id, v] of await badgeOnboardingState(
        db,
        orgId,
        mode,
        badgeIds.slice(i, i + SLICE),
        now,
      ))
        out.set(id, v);
    return out;
  }
  const facts = await badgeFacts(db, orgId, mode, badgeIds);
  if (facts.length === 0) return out;
  const staffIds = [...new Set(facts.map((f) => f.staffId))];
  const rows = await badgeAuditRows(
    db,
    orgId,
    facts.map((f) => f.badgeId),
    staffIds,
  );
  for (const f of facts) {
    const mine = rows.filter((r) => r.badgeId === f.badgeId);
    const sent = mine.filter(
      (r) => r.action === 'scan_staff.badge_link' || r.action === 'scan_staff.badge_invite',
    );
    const review = reviewOf(f.badgeId, f.staffId, rows);
    out.set(f.badgeId, {
      state: stateOf(f, review, now),
      invitedAt: sent.length > 0 ? Math.max(...sent.map((r) => r.at)) : null,
      inviteCount: sent.length,
      claimedAt: null,
      pinSetAt: f.pinSetAt,
      wallet: { devices: f.devices, takeovers: f.takeovers, google: f.google },
      firstSignInAt: f.firstSignInAt,
      setupExpiresAt: f.setupExpiresAt,
      review,
    });
  }
  return out;
}

/** One state per person for the staff list: `none` without an active badge in this mode. */
export async function staffBadgeStates(
  db: D1Database,
  orgId: string,
  mode: Mode,
  staffIds: readonly string[],
  now: number,
): Promise<Map<string, BadgeState>> {
  const out = new Map<string, BadgeState>(staffIds.map((id) => [id, 'none']));
  if (staffIds.length === 0) return out;
  const badges: { id: string; staffId: string }[] = [];
  for (let i = 0; i < staffIds.length; i += SLICE)
    badges.push(...(await activeBadgesOf(db, orgId, mode, staffIds.slice(i, i + SLICE))));
  const states = await badgeOnboardingState(
    db,
    orgId,
    mode,
    badges.map((b) => b.id),
    now,
  );
  for (const id of staffIds) {
    const mine = badges.filter((b) => b.staffId === id).map((b) => states.get(b.id)?.state);
    const worst = PERSON_ORDER.find((s) => mine.includes(s));
    if (worst) out.set(id, worst);
  }
  return out;
}

/** The staff list items with their `badgeState` in this mode. */
export async function withBadgeState<T extends { id: string }>(
  db: D1Database,
  orgId: string,
  mode: Mode,
  items: readonly T[],
  now: number,
): Promise<(T & { badgeState: BadgeState })[]> {
  const states = await staffBadgeStates(
    db,
    orgId,
    mode,
    items.map((i) => i.id),
    now,
  );
  return items.map((i) => ({ ...i, badgeState: states.get(i.id) ?? 'none' }));
}

const pushTo = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/**
 * One state per person with an active badge in this org and mode, for the staff list page's people only
 * (the roster's order, cursor and limit + 1). One trip, two statements in flight together, so the list can
 * read it beside its zones. A person without one is absent.
 */
export async function pageStaffBadgeStates(
  db: D1Database,
  orgId: string,
  mode: Mode,
  page: StaffPage,
  now: number,
): Promise<Map<string, BadgeState>> {
  const [facts, rows] = await Promise.all([
    activeBadgeFactsOfPage(db, orgId, mode, page),
    badgeAuditRowsOfPage(db, orgId, mode, page),
  ]);
  const byBadge = new Map<string, BadgeAuditRow[]>();
  const byStaff = new Map<string, BadgeAuditRow[]>();
  for (const r of rows) {
    if (r.badgeId !== null) pushTo(byBadge, r.badgeId, r);
    pushTo(byStaff, r.staffId, r);
  }
  const mine = new Map<string, BadgeState[]>();
  for (const f of facts) {
    const related = [...(byBadge.get(f.badgeId) ?? []), ...(byStaff.get(f.staffId) ?? [])];
    pushTo(mine, f.staffId, stateOf(f, reviewOf(f.badgeId, f.staffId, related), now));
  }
  const out = new Map<string, BadgeState>();
  for (const [staffId, states] of mine) {
    const worst = PERSON_ORDER.find((s) => states.includes(s));
    if (worst) out.set(staffId, worst);
  }
  return out;
}
