import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { BadgeSunUse, RollingUse } from './badge-commit.ts';
import type { BadgePassFacts } from './repo-badge-reads.ts';
import { linkedPassesOfUser } from './repo-badge-reads.ts';
import { tagStateOf, tagStateStmt, tagsOn, tagsSwitchStmt } from './repo-tags-resolve.ts';
import { assertReadMatches, identifyRead, refusedRead, type SunWho } from './tags-sun.ts';

/** Why a read is not a usable badge. For the audit row and logs only: never shown, never in a response. */
export type BadgeRefusalCause =
  | 'badges_off'
  | 'not_badge'
  | 'portal_code'
  | 'rolling_expired'
  | 'rolling_used'
  | 'rolling_static'
  | 'not_found'
  | 'tag_refused'
  | 'tag_inactive'
  | 'tag_ambiguous'
  | 'tag_after_link'
  | 'tag_not_accepted'
  | 'pass_inactive'
  | 'print_inactive'
  | 'not_linked'
  | 'staff_inactive';

/** The one refusal shape: a code from the contract and an internal cause. No name, email or pass detail. */
export interface BadgeRefusal {
  ok: false;
  code: 'BADGE_NOT_ACCEPTED' | 'BADGE_INACTIVE' | 'BADGE_CODE_USED';
  cause: BadgeRefusalCause;
}

/** The device presenting the read, in its org and mode. */
export type BadgeScope = SunWho;

interface TargetBase {
  passId: string | null;
  facts?: BadgePassFacts;
  /** A tag read: its active binding, whose `bound_at` must precede the link (H1). */
  bindingId?: string;
  /** A rolling read: the verified step, raised in the commit. */
  rolling?: RollingUse;
}
/** What a read names, before the link and the pass are checked. A Secure read always carries its counter. */
export type Target =
  | (TargetBase & { factor: 'secure-nfc'; sun: BadgeSunUse })
  | (TargetBase & { factor: Exclude<BadgeFactor, 'secure-nfc'>; sun: null });

export const refuse = (code: BadgeRefusal['code'], cause: BadgeRefusalCause): BadgeRefusal => ({
  ok: false,
  code,
  cause,
});
export const notAccepted = (cause: BadgeRefusalCause) => refuse('BADGE_NOT_ACCEPTED', cause);

/** A Basic tag by UID (`basic-nfc`) or a verified Secure tag (`secure-nfc`) with an active binding. */
export async function tagIdentityTarget(
  ctx: ServiceContext,
  scope: BadgeScope,
  tag: TagRead,
  secure: boolean,
): Promise<Target | BadgeRefusal> {
  if (secure && !(await entitledIn(ctx, scope.orgId, 'nfc', scope.mode, 'secure')))
    return notAccepted('tag_refused');
  try {
    const identity = await identifyRead(ctx, scope, tag, scope.burnAs);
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
    let passId: string | null = binding.passId;
    if (binding.scope === 'user') {
      if (!binding.userId || !binding.userActive) return notAccepted('tag_inactive');
      // Inactive linked passes count too: a person with two links is ambiguous whatever their state.
      const linked = await linkedPassesOfUser(db, scope.orgId, scope.mode, binding.userId);
      if (linked.length > 1) return notAccepted('tag_ambiguous');
      passId = linked[0] ?? null;
    }
    const proof = identity.sun;
    return proof
      ? {
          factor: 'secure-nfc',
          passId,
          bindingId: binding.id,
          sun: {
            tagId: state.id,
            seen: {
              keysetId: proof.keysetId,
              slug: proof.slug,
              keyVersion: proof.keyVersion,
              ctr: proof.ctr,
              ...(proof.uidFixed ? { uidFixed: true } : {}),
            },
          },
        }
      : { factor: 'basic-nfc', passId, bindingId: binding.id, sun: null };
  } catch (error) {
    if (!refusedRead(error)) throw error;
    return notAccepted('tag_refused');
  }
}
