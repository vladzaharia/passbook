import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../shared/kiosk-refusal.ts';
import type { Grant } from '../../platform/authority.ts';
import { type GrantCond, tenantSql } from '../../platform/authority-cond.ts';
import { writePart } from '../../platform/authority-include.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { LastRefusal } from '../kiosk/repo-staff-menu.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { type BadgeLevelPolicy, checkLevel, pinNeeded } from './badge-level.ts';
import type { ResolvedBadge } from './badge-resolve.ts';
import { kioskFloor } from './kiosk-badge-budget.ts';
import {
  type BadgeChallengeRow,
  consumeBadgeChallenge,
  peekBadgeChallenge,
  takeBadgeChallengeTry,
} from './repo-badge-challenges.ts';
import { type VerifiedBadgePin, verifyBadgePin } from './staff-badge-pin.ts';
import { challengeInvalid, issueBadgeChallenge } from './staff-badge-sign-in.ts';

/**
 * What a grant was made for. `kiosk_admit` is a read that met the level (or the challenge that asks for
 * the personal PIN); `kiosk_admit_pinned` is the grant issued once that PIN verified.
 */
export type ApprovalKind = 'kiosk_admit' | 'kiosk_admit_pinned';

export interface ApprovalGrant {
  grant: string;
  expiresAt: number;
}

/** The hash a grant is bound to: the refused scan, its pass and reason, and the kiosk. */
export const kioskApprovalRequestHash = (
  kind: ApprovalKind,
  refusal: Pick<LastRefusal, 'id' | 'passId' | 'reason'>,
  scannerId: string,
): Promise<string> =>
  sha256Hex(JSON.stringify([kind, refusal.id, refusal.passId, refusal.reason, scannerId]));

/**
 * What a badge read alone needs to approve at a kiosk: `none`, `personal` (the personal PIN lifts it) or
 * null (nothing can). The kiosk floor applies, so the org's level is never lower than Medium here.
 */
export const approvalPinNeeded = (
  resolved: Pick<ResolvedBadge, 'factor' | 'hasPersonalPin'>,
  policy: BadgeLevelPolicy,
  scanner: { deviceRole?: unknown },
) => pinNeeded(resolved.factor, 'approve', policy, resolved.hasPersonalPin, kioskFloor(scanner));

/**
 * Issues a grant for one refused scan: single use, scanner-bound, about 60 s and never past the
 * refusal's own window. It names the person; the read that made it is not stored.
 */
export async function issueApprovalGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  resolved: ResolvedBadge,
  refusal: LastRefusal,
  kind: ApprovalKind,
): Promise<ApprovalGrant> {
  const scannerId = actor.scanner?.id;
  const ttlMs = Math.min(
    BADGE_LIMITS.challengeMs,
    refusal.at + LAST_REFUSAL_FRESH_MS - ctx.clock.now(),
  );
  if (!scannerId || ttlMs <= 0) throw challengeInvalid();
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  // Nothing a person can show reaches the level, or a pinned grant for a person with no personal PIN.
  if (approvalPinNeeded(resolved, policy, actor.scanner ?? {}) === null) throw challengeInvalid();
  if (kind === 'kiosk_admit_pinned' && !resolved.hasPersonalPin) throw challengeInvalid();
  const requestHash = await kioskApprovalRequestHash(kind, refusal, scannerId);
  const { challenge, expiresAt } = await issueBadgeChallenge(ctx, actor, resolved, 'override', {
    requestHash,
    ttlMs,
  });
  return { grant: challenge, expiresAt };
}

/** What a live grant row is, once it is known to be this kiosk's and bound to the newest refusal. */
async function openGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  grant: string,
  refusal: LastRefusal,
  step: 'pin' | 'redeem',
): Promise<{ row: BadgeChallengeRow; scannerId: string; now: number }> {
  const scannerId = actor.scanner?.id;
  if (!scannerId) throw challengeInvalid();
  const now = ctx.clock.now();
  const row = await peekBadgeChallenge(ctx.env.DB, actor.orgId, scannerId, grant, now);
  if (row?.purpose !== 'override' || !row.staffId || !row.factor) throw challengeInvalid();
  const [plain, pinned] = await Promise.all([
    kioskApprovalRequestHash('kiosk_admit', refusal, scannerId),
    kioskApprovalRequestHash('kiosk_admit_pinned', refusal, scannerId),
  ]);
  const kind: ApprovalKind | null =
    row.requestHash === plain
      ? 'kiosk_admit'
      : row.requestHash === pinned
        ? 'kiosk_admit_pinned'
        : null;
  if (!kind) throw challengeInvalid();
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  const floor = kioskFloor(actor.scanner ?? {});
  const alone = checkLevel({ factor: row.factor, pin: 'none' }, 'approve', policy, floor).ok;
  const withPin = checkLevel({ factor: row.factor, pin: 'personal' }, 'approve', policy, floor).ok;
  // A plain grant admits only a read that met the level alone; the PIN step takes only one that did not.
  const allowed =
    step === 'pin'
      ? kind === 'kiosk_admit' && !alone && withPin
      : kind === 'kiosk_admit'
        ? alone
        : withPin;
  if (!allowed) throw challengeInvalid();
  return { row, scannerId, now };
}

const consume = (
  ctx: ServiceContext,
  actor: ScanActor,
  scannerId: string,
  row: BadgeChallengeRow,
) =>
  consumeBadgeChallenge(ctx.env.DB, actor.orgId, {
    id: row.id,
    scannerId,
    purpose: 'override',
    now: ctx.clock.now(),
    staffId: row.staffId,
    requestHash: row.requestHash,
  });

/**
 * Takes the grant that admits, exactly once. `refusal` is the kiosk's newest refusal now: a grant made
 * for any other scan, pass, reason or kiosk no longer matches its hash and is refused, as is one that is
 * used or expired or whose person changed since it was issued. Every miss is one error.
 */
export async function takeApprovalGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  grant: string,
  refusal: LastRefusal,
): Promise<BadgeChallengeRow> {
  const { row, scannerId } = await openGrant(ctx, actor, grant, refusal, 'redeem');
  const taken = await consume(ctx, actor, scannerId, row);
  if (!taken) throw challengeInvalid();
  return taken;
}

/** The live grant for this refusal, left unspent: the admit's own batch spends it (`spendApprovalGrant`). */
export async function peekApprovalGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  grant: string,
  refusal: LastRefusal,
): Promise<BadgeChallengeRow> {
  return (await openGrant(ctx, actor, grant, refusal, 'redeem')).row;
}

/**
 * Spends the grant in the admit's own batch, under the conditions `consumeBadgeChallenge` holds it to,
 * and only while the refusal is still open and the kiosk's newest scan. Returns the condition the admit
 * must also meet: the grant is spent. A refused admit commits nothing, so the grant stays usable.
 */
export function spendApprovalGrant(
  g: Grant,
  row: BadgeChallengeRow,
  refusal: { id: string; at: number },
  now: number,
): GrantCond {
  g.include(
    writePart(
      `UPDATE scan_badge_challenges SET consumed_at = ?
       WHERE id = ? AND org_id = {org} AND scanner_id = ? AND purpose = 'override'
         AND consumed_at IS NULL AND expires_at > ?
         AND staff_id IS ? AND request_hash IS ?
         AND (staff_auth_epoch IS NULL
              OR staff_auth_epoch = (SELECT s.auth_epoch FROM scan_staff s
                WHERE s.id = scan_badge_challenges.staff_id AND s.org_id = {org}))
         AND NOT EXISTS (SELECT 1 FROM scans o WHERE o.org_id = {org} AND o.override_of = ? AND o.outcome = 'ok')
         AND NOT EXISTS (SELECT 1 FROM scans x WHERE x.org_id = {org} AND x.mode = {mode}
           AND x.actor_key = ? AND x.state = 'done'
           AND (x.at > ? OR (x.at = ? AND x.id > ?)))
         AND {grant}`,
      [
        now,
        row.id,
        row.scannerId,
        now,
        row.staffId,
        row.requestHash,
        refusal.id,
        `s:${row.scannerId}`,
        refusal.at,
        refusal.at,
        refusal.id,
      ],
    ),
  );
  return tenantSql(
    `EXISTS (SELECT 1 FROM scan_badge_challenges c WHERE c.id = ? AND c.org_id = {org} AND c.consumed_at = ?)`,
    [row.id, now],
  );
}

/**
 * Takes the challenge that asks for the personal PIN: one try is counted on the challenge before the PIN
 * is looked at (the same tries as a badge sign-in), then the PIN is checked on the D16 counters. Wrong
 * tries lock the challenge; a right PIN consumes it. `rehash` is the PIN's hash on the current MAC root
 * when it verified against an older one; the caller writes it with `addPinRehash` in the grant that acts.
 */
export async function takeApprovalPin(
  ctx: ServiceContext,
  actor: ScanActor,
  grant: string,
  refusal: LastRefusal,
  pin: string,
): Promise<{ row: BadgeChallengeRow; rehash: VerifiedBadgePin['rehash'] }> {
  const { row, scannerId, now } = await openGrant(ctx, actor, grant, refusal, 'pin');
  if (!row.staffId) throw challengeInvalid();
  if (!(await takeBadgeChallengeTry(ctx.env.DB, actor.orgId, scannerId, row.id, now)))
    throw challengeInvalid();
  const verified = await verifyBadgePin(
    ctx,
    { orgId: actor.orgId, scannerId, staffId: row.staffId },
    pin,
  );
  const taken = await consume(ctx, actor, scannerId, row);
  if (!taken) throw challengeInvalid();
  return { row: taken, rehash: verified.rehash };
}
