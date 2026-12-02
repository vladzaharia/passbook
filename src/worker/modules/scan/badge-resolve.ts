import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import { type BadgePolicy, BadgeReadSchema } from '../../../shared/contracts/scan-badges.ts';
import { validityOf } from '../../../shared/pass-view/validity.ts';
import { classifyRollingRead, type RollingRead } from '../../../shared/rolling-code.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { SunProof } from '../nfc/systems/sun.ts';
import { printCodeRef } from '../prints/codes.ts';
import { cleanCode, codeKeyOf } from './codes.ts';
import { tagReadOf } from './evaluate-tag.ts';
import {
  type BadgePassFacts,
  badgePassById,
  badgePassByPrintRef,
  badgePassByScanCode,
  linkedPassesOfUser,
  staffEnabled,
} from './repo-badge-reads.ts';
import { findActiveBadgeByPass } from './repo-staff-badges.ts';
import { tagStateOf, tagStateStmt, tagsOn, tagsSwitchStmt } from './repo-tags-resolve.ts';
import { assertReadMatches, identifyRead, refusedRead, type SunWho } from './tags-sun.ts';

/** Why a read is not a usable badge. For the audit row and logs only: never shown, never in a response. */
export type BadgeRefusalCause =
  | 'badges_off'
  | 'not_badge'
  | 'portal_code'
  | 'rolling_unavailable'
  | 'not_found'
  | 'tag_refused'
  | 'tag_inactive'
  | 'tag_ambiguous'
  | 'pass_inactive'
  | 'print_inactive'
  | 'not_linked'
  | 'staff_inactive';

/** The one refusal shape: a code from the contract and an internal cause. No name, email or pass detail. */
export interface BadgeRefusal {
  ok: false;
  code: 'BADGE_NOT_ACCEPTED' | 'BADGE_INACTIVE';
  cause: BadgeRefusalCause;
}

/** A read the server classified and resolved to an active link of an enabled staff member. */
export interface ResolvedBadge {
  ok: true;
  factor: BadgeFactor;
  badgeId: string;
  staffId: string;
  passId: string;
  /** A Secure tag read: the proof whose counter the commit must use (BL5); the read here only checks it is fresh. */
  sun: SunProof | null;
}

/** The device presenting the read, in its org and mode. */
export type BadgeScope = SunWho;
/** The part of the org's badge policy classification needs. The caller reads it uncached (D7). */
export type BadgeSwitch = Pick<BadgePolicy, 'enabled'>;

interface Target {
  factor: BadgeFactor;
  passId: string | null;
  facts?: BadgePassFacts;
  sun: SunProof | null;
}

const refuse = (code: BadgeRefusal['code'], cause: BadgeRefusalCause): BadgeRefusal => ({
  ok: false,
  code,
  cause,
});
const notAccepted = (cause: BadgeRefusalCause) => refuse('BADGE_NOT_ACCEPTED', cause);

/**
 * BL11 STUB. A verified rolling code (channels G, A, S) is a `rolling` factor once BL11 lands the seed,
 * key versions and verify; until then every rolling read is refused. Keep this signature: BL11/BL12
 * replace the body with handle lookup, `verifyRollingValue` and the D12 mark rule.
 */
function resolveRolling(
  _ctx: ServiceContext,
  _scope: BadgeScope,
  _read: Extract<RollingRead, { kind: 'rolling' }>,
): Target | BadgeRefusal {
  return notAccepted('rolling_unavailable');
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
): Promise<Target | BadgeRefusal> {
  const rolling = classifyRollingRead(raw);
  if (rolling.kind === 'rolling')
    return rolling.credentialAllowed
      ? resolveRolling(ctx, scope, rolling)
      : notAccepted(rolling.channel === 'W' ? 'portal_code' : 'not_badge');
  const clean = cleanCode(raw);
  const key = codeKeyOf(clean);
  if (key) {
    const facts = await badgePassByScanCode(ctx.env.DB, scope.orgId, scope.mode, key);
    return facts
      ? { factor: 'static', passId: facts.id, facts, sun: null }
      : notAccepted('not_found');
  }
  const ref = await printCodeRef(ctx.env, scope.orgId, scope.mode, clean);
  if (!ref) return notAccepted('not_badge');
  const facts = await badgePassByPrintRef(ctx.env.DB, scope.orgId, scope.mode, ref);
  if (!facts) return notAccepted('not_found');
  if (facts.printStatus !== 'active') return refuse('BADGE_INACTIVE', 'print_inactive');
  return { factor: 'printed', passId: facts.id, facts, sun: null };
}

/** A tag: a Basic tag by UID (`basic-nfc`), a verified Secure tag (`secure-nfc`), or NDEF text read as a code. */
async function tagTarget(
  ctx: ServiceContext,
  scope: BadgeScope,
  tag: TagRead,
): Promise<Target | BadgeRefusal> {
  const read = tagReadOf(tag, ctx.env);
  if (!read) return notAccepted('tag_refused');
  if ('code' in read) return codeTarget(ctx, scope, read.code);
  if ('sun' in read && !(await entitledIn(ctx, scope.orgId, 'nfc', scope.mode, 'secure')))
    return notAccepted('tag_refused');
  try {
    const identity = await identifyRead(ctx, scope, tag);
    const db = ctx.env.DB;
    const [stateResult, switchResult] = await db.batch([
      tagStateStmt(db, scope.orgId, scope.mode, identity.ref),
      tagsSwitchStmt(db, scope.orgId),
    ]);
    if (!tagsOn(switchResult)) return notAccepted('tag_inactive');
    const state = tagStateOf(stateResult);
    if (!state) return notAccepted('not_found');
    await assertReadMatches(ctx, scope, identity, state);
    const binding = state.binding;
    if (state.status !== 'active' || state.lostAt !== null || !binding)
      return notAccepted('tag_inactive');
    if (binding.expiresAt !== null && binding.expiresAt <= ctx.clock.now())
      return notAccepted('tag_inactive');
    const factor = identity.system === 'sun' ? 'secure-nfc' : 'basic-nfc';
    if (binding.scope === 'pass') return { factor, passId: binding.passId, sun: identity.sun };
    if (!binding.userId || !binding.userActive) return notAccepted('tag_inactive');
    const linked = await linkedPassesOfUser(db, scope.orgId, scope.mode, binding.userId);
    if (linked.length > 1) return notAccepted('tag_ambiguous');
    return { factor, passId: linked[0] ?? null, sun: identity.sun };
  } catch (error) {
    if (!refusedRead(error)) throw error;
    return notAccepted('tag_refused');
  }
}

/** D3: a voided, expired, removed, deleted, quarantined or mid-transfer pass is inert. */
function passActive(ctx: ServiceContext, orgId: string, facts: BadgePassFacts): boolean {
  if (facts.status !== 'active' || facts.deletedAt !== null || facts.removedAt !== null)
    return false;
  if (facts.quarantined || facts.transferPending) return false;
  let passJson: { voided?: unknown; expirationDate?: unknown } = {};
  if (facts.passJson !== null) {
    try {
      passJson = JSON.parse(facts.passJson) as typeof passJson;
    } catch (error) {
      // A pass.json that does not parse cannot show it is valid: inert.
      ctx.log.warn('scan.badge_pass_json', { orgId, code: 'PASS_JSON_INVALID', error });
      return false;
    }
  }
  return validityOf(passJson, ctx.clock.now()).status === 'active';
}

/**
 * Classifies a badge read and resolves it to an active staff badge link in the device's org and mode
 * (badge design D4, D3). Reads only: no counter, mark or row is written; a Secure read's counter is
 * used by the caller's commit. Refusals log the cause under `scan.badge_refused`; callers answer the
 * one message and audit `code` and `cause`.
 */
export async function resolveBadgeRead(
  ctx: ServiceContext,
  scope: BadgeScope,
  read: unknown,
  policy: BadgeSwitch,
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
  policy: BadgeSwitch,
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
      : await codeTarget(ctx, scope, parsed.data.code);
  if ('ok' in target) return target;
  if (!target.passId) return notAccepted('not_linked');
  const db = ctx.env.DB;
  const facts = target.facts ?? (await badgePassById(db, scope.orgId, scope.mode, target.passId));
  if (!facts) return notAccepted('not_found');
  if (!passActive(ctx, scope.orgId, facts)) return refuse('BADGE_INACTIVE', 'pass_inactive');
  const link = await findActiveBadgeByPass(db, scope.orgId, facts.id, scope.mode);
  if (!link) return notAccepted('not_linked');
  if (!(await staffEnabled(db, scope.orgId, link.staffId))) return notAccepted('staff_inactive');
  return {
    ok: true,
    factor: target.factor,
    badgeId: link.id,
    staffId: link.staffId,
    passId: facts.id,
    sun: target.sun,
  };
}
