import type { ServiceContext } from '../../../platform/service-context.ts';
import { groupByKey } from '../repo-groups.ts';
import { ruleSourcesForRoles } from '../repo-sources.ts';
import { endUndelegatedRules } from '../rules-undelegated.ts';
import type { GroupKey, SignupKind, SignupSpec, Target } from '../types.ts';
import type { Invite } from './resolve.ts';

/** Signup tokens carry at most this many custom groups (the binding refuses more). */
const MAX_GROUPS = 5;

const ROLES_OF: Record<SignupKind, Target[]> = {
  member: ['console'],
  developer: ['developer'],
  member_developer: ['developer', 'console'],
  platform: [],
};

/**
 * What the invitation puts a person in, from the row alone: console for a membership, developer for developer
 * access, and the custom groups whose org rules the invited roles meet at this moment. More than five rules'
 * groups are cut to the first five; the drain adds the rest once the membership exists.
 */
export async function signupSpecOf(db: D1Database, invite: Invite): Promise<SignupSpec> {
  const kind: SignupKind =
    invite.kind === 'member'
      ? 'member'
      : invite.row.member_id !== null
        ? 'member_developer'
        : 'developer';
  const rules =
    invite.row.member_roles === null
      ? []
      : await ruleSourcesForRoles(db, invite.row.org_id, invite.row.member_roles);
  const groups: GroupKey[] = [...new Set(rules.map((r) => r.group_key))].slice(0, MAX_GROUPS);
  return groups.length ? { kind, groups } : { kind };
}

/**
 * `signupSpecOf` after the delegable sweep, which runs only when the spec has groups. When the binding's listing
 * cannot be read the sweep is unknown, so only groups PassBook made (recorded `custom`) stay in the spec.
 */
export async function guardedSpecOf(ctx: ServiceContext, invite: Invite): Promise<SignupSpec> {
  const db = ctx.env.DB;
  const spec = await signupSpecOf(db, invite);
  if (!spec.groups?.length) return spec;
  const ended = await endUndelegatedRules(ctx, { lenient: true });
  if (ended === null) {
    const kept: GroupKey[] = [];
    for (const key of spec.groups)
      if ((await groupByKey(db, key))?.kind === 'custom') kept.push(key);
    if (kept.length < spec.groups.length)
      ctx.log.warn('idp.rules_sweep_skipped', { code: 'IDP_RULES_SWEEP_FAILED', dropped: true });
    return kept.length ? { kind: spec.kind, groups: kept } : { kind: spec.kind };
  }
  return ended > 0 ? signupSpecOf(db, invite) : spec;
}

/** The targets a spec stands for: what an existing account is given at once when it claims the invitation. */
export const targetsOfSpec = (spec: SignupSpec): Target[] => [
  ...ROLES_OF[spec.kind],
  ...(spec.groups ?? []).map((key): Target => `g:${key}`),
];
