import {
  TAG_PROGRAM_BIND_REFUSALS,
  type TagProgramBindRefusal,
} from '../../../shared/contracts/nfc-tag-programs.ts';
import type { Check } from '../../platform/authority-checks.ts';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { ownerActiveCheck } from '../scan/repo-tags-bind.ts';
import { assertBindableIfScannable, assertPassTakesTag } from './pass-state.ts';
import { bindPolicy } from './policy.ts';
import { ownerIsActive } from './repo-enrollments.ts';
import { activeBinding, passFacts } from './repo-tag-bindings.ts';
import { orgTagCount, tagByRef } from './repo-tags.ts';
import { type BindPlan, bindChecks } from './repo-tags-write.ts';
import { assuranceOfSystem } from './systems/registry.ts';
import type { SunProof } from './systems/sun.ts';
import type { WriteAuthority } from './tag-write-authority.ts';
import { decideBind, TAGS_PER_ORG_MODE } from './tags.ts';

export interface WriteBind {
  tagId: string;
  /** The tag row to create; null when the tag is known. */
  newTag: NonNullable<BindPlan['newTag']> | null;
  /** Null when the tag is already bound to this target. */
  plan: BindPlan | null;
  checks: Check[];
}

export const refusalOf = (code: string): TagProgramBindRefusal =>
  (TAG_PROGRAM_BIND_REFUSALS as readonly string[]).includes(code)
    ? (code as TagProgramBindRefusal)
    : 'TAG_BIND_REFUSED';

interface Target {
  tagRef: string;
  hint: string;
  passId: string;
  scope: 'pass' | 'user';
  typeId: string | null;
  /** A verified SUN read of a prepared Secure spare (D10): the tag must exist unbound, and the bind consumes the counter. */
  sun?: SunProof | null;
}

/**
 * The bind a written tag gets: the rules of an admin bind (`bindTag`) under the writer's own right to assign.
 * A tag that cannot take it throws an AppError; the caller starts with that and, after the tag is written,
 * keeps the tag as a spare and reports the code.
 */
export async function planWriteBind(
  ctx: ServiceContext,
  a: WriteAuthority,
  t: Target,
): Promise<WriteBind> {
  if (!(t.scope === 'user' ? a.rights.assignAll : a.rights.assign))
    throw new ForbiddenError('You cannot assign tags here.', 'TAG_ASSIGN_FORBIDDEN');
  const pass = await passFacts(ctx.env.DB, t.passId);
  if (!pass || pass.orgId !== a.orgId || pass.mode !== a.mode || pass.deletedAt !== null)
    throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  if (t.scope === 'user' && !(await ownerIsActive(ctx.env.DB, pass.ownerUserId)))
    throw new ValidationError('This person has no account yet.', [], 'TAG_NO_ACCOUNT');
  await assertBindableIfScannable(ctx, a.orgId, pass.id);
  const candidate = await assertPassTakesTag(
    ctx,
    a.orgId,
    pass.id,
    t.sun ? assuranceOfSystem('sun') : 'basic',
  );
  const tag = await tagByRef(ctx.env.DB, a.orgId, a.mode, t.tagRef);
  if (t.sun && tag?.system !== 'sun') throw new NotFoundError('Tag not found.', 'TAG_NOT_FOUND');
  if (!t.sun && tag && tag.system !== 'uid')
    throw new ConflictError('This is a Secure tag. Tap it on a scanner.', 'TAG_SECURE_NEEDS_TAP');
  const active = tag ? await activeBinding(ctx.env.DB, tag.id) : null;
  if (t.sun && active)
    throw new ConflictError('This tag is already assigned.', 'TAG_ALREADY_ASSIGNED');
  const decision = decideBind(tag, active, pass, { scope: t.scope, move: false }, ctx.clock.now());
  const tagId = tag?.id ?? ctx.ids.id();
  if (decision.status === 'already_bound') return { tagId, newTag: null, plan: null, checks: [] };
  const policy = await bindPolicy(ctx, {
    orgId: a.orgId,
    passId: pass.id,
    candidate,
    scope: t.scope,
    system: t.sun ? 'sun' : 'uid',
    tag,
    typeId: t.typeId ?? undefined,
    ending: decision.end?.id ?? null,
    typed: true,
  });
  if (!tag && (await orgTagCount(ctx.env.DB, a.orgId, a.mode)) >= TAGS_PER_ORG_MODE)
    throw new ConflictError('This organization has the most tags allowed.', 'TAG_LIMIT');
  const newTag = tag
    ? null
    : {
        ref: t.tagRef,
        hint: t.hint,
        label: null,
        system: 'uid' as const,
        typeId: policy.type?.id ?? null,
      };
  const plan: BindPlan = {
    tagId,
    newTag,
    ...(t.sun ? { sun: t.sun } : {}),
    expiryDays: policy.expiryDays,
    endsAt: policy.endsAt,
    endLapsed: policy.lapsed,
    bindingId: ctx.ids.id(),
    passId: pass.id,
    scope: t.scope,
    userId: t.scope === 'user' ? pass.ownerUserId : null,
    end: decision.end,
    holderGeneration: pass.credentialGeneration,
    holderOwner: pass.ownerUserId,
    clearsLost: tag?.lostAt != null,
    lends: policy.type?.use === 'visitor',
    source: a.source,
    actor: bindActorOf(a),
    keyId: a.actor.type === 'api_key' ? a.actor.id : null,
    scannerId: a.scannerId,
    orgId: a.orgId,
    mode: a.mode,
  };
  return {
    tagId,
    newTag,
    plan,
    checks: [...bindChecks(plan), ...(plan.userId ? [ownerActiveCheck(plan.userId)] : [])],
  };
}

/** The actor a binding names: staff or scanner on a device, the user, or `k:<keyId>` for a key. */
export function bindActorOf(a: WriteAuthority): BindPlan['actor'] {
  if (a.actor.type === 'scanner')
    return a.actor.staffId
      ? { type: 'staff', id: a.actor.staffId }
      : { type: 'scanner', id: a.actor.id };
  return { type: 'user', id: a.actor.type === 'api_key' ? `k:${a.actor.id}` : a.actor.id };
}

/** An AppError becomes the reason the tag is kept as a spare; anything else is a fault. */
export function asRefusal(error: unknown): TagProgramBindRefusal {
  if (error instanceof AppError) return refusalOf(error.code);
  throw error;
}
