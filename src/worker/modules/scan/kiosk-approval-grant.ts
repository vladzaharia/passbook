import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../shared/kiosk-refusal.ts';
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
} from './repo-badge-challenges.ts';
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
  const requestHash = await kioskApprovalRequestHash(kind, refusal, scannerId);
  const { challenge, expiresAt } = await issueBadgeChallenge(ctx, actor, resolved, 'override', {
    requestHash,
    ttlMs,
  });
  return { grant: challenge, expiresAt };
}

/**
 * Takes a grant exactly once. `refusal` is the kiosk's newest refusal now: a grant made for any other
 * scan, pass, reason or kiosk no longer matches its hash and is refused, as is one that is used or
 * expired or whose person changed. `step` 'pin' takes the challenge that asks for the personal PIN
 * (the caller verifies the PIN); 'redeem' takes the grant that admits. Every miss is one error.
 */
export async function takeApprovalGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  grant: string,
  refusal: LastRefusal,
  step: 'pin' | 'redeem',
): Promise<BadgeChallengeRow> {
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
  const taken = await consumeBadgeChallenge(ctx.env.DB, actor.orgId, {
    id: grant,
    scannerId,
    purpose: 'override',
    now,
    staffId: row.staffId,
    requestHash: row.requestHash,
  });
  if (!taken) throw challengeInvalid();
  return taken;
}
