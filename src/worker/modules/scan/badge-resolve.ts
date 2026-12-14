import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import { type BadgePolicy, BadgeReadSchema } from '../../../shared/contracts/scan-badges.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { printCodeRefs } from '../prints/codes.ts';
import { countOrgQuadMiss, refuseOverQuadCap, typedQuadRefs } from '../quad-codes/caps.ts';
import { type BadgeCommit, type BadgeSunUse, badgeCommit } from './badge-commit.ts';
import { passActive } from './badge-pass-active.ts';
import {
  type BadgeRefusal,
  type BadgeScope,
  notAccepted,
  refuse,
  type Target,
  tagIdentityTarget,
} from './badge-resolve-tag.ts';
import { cleanCode, codeKeyOf } from './codes.ts';
import { tagReadOf } from './evaluate-tag.ts';
import {
  badgePassById,
  badgePassByPrintRef,
  badgePassByQuadRef,
  badgePassByScanCode,
  badgeTagAccepted,
  bindingBoundAt,
  staffFacts,
} from './repo-badge-reads.ts';
import { passRollingOn } from './repo-rolling-marks.ts';
import { findActiveBadgeByPass } from './repo-staff-badges.ts';
import { type RollingParsed, verifyRollingRead } from './rolling-verify.ts';

export type { BadgeRefusal, BadgeRefusalCause, BadgeScope } from './badge-resolve-tag.ts';

interface ResolvedBase {
  ok: true;
  badgeId: string;
  staffId: string;
  passId: string;
  /** A personal PIN is set: `pinNeeded` may ask for it (L2). */
  hasPersonalPin: boolean;
}
/**
 * A read resolved to an active link of an enabled staff member. `commit` is required and goes through
 * `badgeCommitGrant`, which opens the acting grant with its checks and adds a Secure read's counter update.
 */
export type ResolvedBadge =
  | (ResolvedBase & { factor: 'secure-nfc'; commit: BadgeCommit<BadgeSunUse> })
  | (ResolvedBase & { factor: Exclude<BadgeFactor, 'secure-nfc'>; commit: BadgeCommit<null> });

/** The part of the org's badge policy classification needs. */
export type BadgeSwitch = Pick<BadgePolicy, 'enabled'>;
/** BL8 `readBadgePolicy`, read uncached by the caller: the revision is fenced at commit (D7). */
export interface BadgePolicyRead {
  policy: BadgeSwitch;
  configRevision: number;
}

/**
 * A rolling code (channels G, S, A) is a `rolling` factor when it verifies as a credential (D4, D10, D12): the
 * handle names a live pass in the device's org and mode, the value fits the channel's windows and its step is
 * above the pass's mark. The step is raised in the commit, so the same step cannot be used again.
 */
async function resolveRolling(
  ctx: ServiceContext,
  scope: BadgeScope,
  read: RollingParsed,
): Promise<Target | BadgeRefusal> {
  const verdict = await verifyRollingRead(ctx, scope, read, 'credential', ctx.clock.now());
  if (!verdict.ok) {
    if (verdict.reason === 'used') {
      // The link first (L1): a pass with no badge gives no hint that its code was just read.
      const link = await findActiveBadgeByPass(ctx.env.DB, scope.orgId, verdict.passId, scope.mode);
      return link ? refuse('BADGE_CODE_USED', 'rolling_used') : notAccepted('not_linked');
    }
    if (verdict.reason === 'expired') return notAccepted('rolling_expired');
    return notAccepted(verdict.reason === 'portal' ? 'portal_code' : 'not_found');
  }
  return {
    factor: 'rolling',
    passId: verdict.passId,
    sun: null,
    rolling: { handleRef: verdict.handleRef, channel: verdict.channel, step: verdict.step },
  };
}

/**
 * A code: a rolling code (portal `W` or one embedded in other text is never a badge), a pass's scan code
 * (`static`) or a print code (`printed`). Anything else (member number, lookup, barcode hash, serial,
 * pass id) is refused without being looked up.
 */
async function codeTarget(
  ctx: ServiceContext,
  scope: BadgeScope,
  raw: string,
  method: 'camera' | 'wedge' | 'nfc',
): Promise<Target | BadgeRefusal> {
  const rolling = classifyRollingRead(raw);
  if (rolling.kind === 'rolling')
    return rolling.credentialAllowed
      ? resolveRolling(ctx, scope, rolling)
      : notAccepted(rolling.channel === 'W' ? 'portal_code' : 'not_badge');
  const clean = cleanCode(raw);
  const key = codeKeyOf(clean);
  if (key) {
    const facts = await badgePassByScanCode(
      ctx.env.DB,
      scope.orgId,
      scope.mode,
      await scanCodeDigest(key),
    );
    if (!facts) return notAccepted('not_found');
    // The live code is the credential of a rolling pass: its static scan code signs no one in (BL12b).
    if (await passRollingOn(ctx.env.DB, scope.orgId, scope.mode, facts.id)) {
      ctx.log.info('scan.rolling_static_refused', {
        orgId: scope.orgId,
        code: 'ROLLING_STATIC_REFUSED',
      });
      return notAccepted('rolling_static');
    }
    return { factor: 'static', passId: facts.id, facts, sun: null };
  }
  // A QuadCode is typed: only a keyboard wedge, and never on a kiosk or a device of unproven role, reads one as a badge.
  const quadRefs =
    method === 'wedge' && scope.deviceRole != null && !isKioskRole(scope.deviceRole)
      ? await typedQuadRefs(ctx.env, scope.orgId, scope.mode, { method: 'manual', code: raw })
      : [];
  if (quadRefs.length > 0) {
    await refuseOverQuadCap(ctx, scope.orgId, scope.mode);
    // A typed QuadCode is a static factor, or a printed one for a print's row: neither rolls.
    const quad = await badgePassByQuadRef(
      ctx.env.DB,
      scope.orgId,
      scope.mode,
      quadRefs,
      ctx.clock.now(),
    );
    if (!quad) {
      await countOrgQuadMiss(ctx, scope.orgId, scope.mode);
      return notAccepted('not_found');
    }
    return {
      factor: quad.printStatus === undefined ? 'static' : 'printed',
      passId: quad.id,
      facts: quad,
      sun: null,
    };
  }
  const refs = await printCodeRefs(ctx.env, scope.orgId, scope.mode, clean);
  if (refs.length === 0) return notAccepted('not_badge');
  const facts = await badgePassByPrintRef(ctx.env.DB, scope.orgId, scope.mode, refs);
  return facts
    ? { factor: 'printed', passId: facts.id, facts, sun: null }
    : notAccepted('not_found');
}

/** A tag: NDEF text is read as a code; a UID or a SUN read names a tag and its binding. */
function tagTarget(
  ctx: ServiceContext,
  scope: BadgeScope,
  tag: TagRead,
): Promise<Target | BadgeRefusal> | BadgeRefusal {
  const read = tagReadOf(tag, ctx.env);
  if (!read) return notAccepted('tag_refused');
  if ('code' in read) return codeTarget(ctx, scope, read.code, 'nfc');
  return tagIdentityTarget(ctx, scope, tag, 'sun' in read);
}

/**
 * Classifies a badge read and resolves it to an active staff badge link in the device's org and mode
 * (badge design D4, D3). Reads only: the returned `commit` carries what the caller's batch must check and
 * write. Refusals log the cause under `scan.badge_refused`; callers answer the one message and audit
 * `code` and `cause`.
 */
export async function resolveBadgeRead(
  ctx: ServiceContext,
  scope: BadgeScope,
  read: unknown,
  policy: BadgePolicyRead,
): Promise<ResolvedBadge | BadgeRefusal> {
  const result = await classify(ctx, scope, read, policy);
  if (!result.ok)
    ctx.log.info('scan.badge_refused', {
      orgId: scope.orgId,
      code: result.code,
      cause: result.cause,
    });
  return result;
}

async function classify(
  ctx: ServiceContext,
  scope: BadgeScope,
  read: unknown,
  { policy, configRevision }: BadgePolicyRead,
): Promise<ResolvedBadge | BadgeRefusal> {
  if (policy.enabled !== true) return notAccepted('badges_off');
  // A lookup, member number, pass id or any other shape is not a badge read; the schema also refuses `W`.
  const parsed = BadgeReadSchema.safeParse(read);
  if (!parsed.success) {
    const code = (read as { code?: unknown } | null)?.code;
    const rolling = typeof code === 'string' ? classifyRollingRead(code) : null;
    return notAccepted(rolling?.kind === 'rolling' ? 'portal_code' : 'not_badge');
  }
  const target =
    'tag' in parsed.data
      ? await tagTarget(ctx, scope, parsed.data.tag)
      : await codeTarget(ctx, scope, parsed.data.code, parsed.data.method);
  if ('ok' in target) return target;
  if (!target.passId) return notAccepted('not_linked');
  const db = ctx.env.DB;
  // The link first (L1): a pass with no badge gives no hint of its state.
  const link = await findActiveBadgeByPass(db, scope.orgId, target.passId, scope.mode);
  if (!link) return notAccepted('not_linked');
  if (target.bindingId !== undefined) {
    // H1: the link accepted what the pass carried when it was made; a tag bound since is not part of it.
    const boundAt = await bindingBoundAt(db, scope.orgId, scope.mode, target.bindingId);
    if (boundAt === null) return notAccepted('tag_inactive');
    if (boundAt >= link.createdAt) return notAccepted('tag_after_link');
    // Only the bindings the admin accepted at link time count: not a later owner's, not another pass's.
    if (!(await badgeTagAccepted(db, link.id, target.bindingId)))
      return notAccepted('tag_not_accepted');
  }
  const facts = target.facts ?? (await badgePassById(db, scope.orgId, scope.mode, target.passId));
  if (!facts) return notAccepted('not_found');
  if (!passActive(ctx, scope.orgId, facts)) return refuse('BADGE_INACTIVE', 'pass_inactive');
  if (facts.printStatus !== undefined && facts.printStatus !== 'active')
    return refuse('BADGE_INACTIVE', 'print_inactive');
  const staff = await staffFacts(db, scope.orgId, link.staffId, scope.mode);
  if (!staff) return notAccepted('staff_inactive');
  const fence = {
    orgId: scope.orgId,
    linkId: link.id,
    linkCreatedAt: link.createdAt,
    staffId: link.staffId,
    staffEpoch: staff.authEpoch,
    badgePinSetAt: staff.badgePinSetAt,
    passId: facts.id,
    credentialGeneration: facts.credentialGeneration,
    lifecycleGeneration: facts.lifecycleGeneration,
    configRevision,
    bindingId: target.bindingId ?? null,
  };
  const base = {
    ok: true as const,
    badgeId: link.id,
    staffId: link.staffId,
    passId: facts.id,
    hasPersonalPin: staff.hasPersonalPin,
  };
  return target.factor === 'secure-nfc'
    ? { ...base, factor: target.factor, commit: badgeCommit(fence, target.sun) }
    : { ...base, factor: target.factor, commit: badgeCommit(fence, null, target.rolling ?? null) };
}
