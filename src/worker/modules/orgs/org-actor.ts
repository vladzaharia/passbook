import type { SessionAuth } from '../../platform/auth-types.ts';
import type { FenceSession } from '../org-sso/fence.ts';

/**
 * Who asks the org access choke points (`getOrgAccess`, `requireOrgCapability`, `listMyOrgMemberships`).
 * An org sign-on session carries the one org it may act in (`scopeOrg`); the choke points read no membership
 * of another org for it. `OrgActor.unscoped` is for code that holds no request session (jobs, workflows, cron):
 * `tools/check-org-actor.ts` refuses it anywhere else. The brand means only `orgActorOf` and `OrgActor.unscoped`
 * can build one.
 */
declare const orgActorBrand: unique symbol;

export interface OrgActor {
  readonly [orgActorBrand]: true;
  readonly userId: string;
  /** The org an org sign-on session is fenced to; null for every other caller. */
  readonly scopeOrg: string | null;
  /** The request's record of whether the acted-on org was checked (`fenceOrgSessions`); shared by its copies. */
  readonly check?: { done: boolean };
  /** The request's session, for the enforce fence: an enforced org does not exist for a session that is not org sign-on. */
  readonly session?: FenceSession;
}

export const OrgActor = {
  unscoped: (userId: string): OrgActor => ({ userId, scopeOrg: null }) as OrgActor,
};

/** The actor for a request's session: its `scopeOrg` and check record come from the resolved principal. */
export function orgActorOf(auth: SessionAuth): OrgActor {
  return {
    userId: auth.userId,
    scopeOrg: auth.scopeOrg ?? null,
    check: auth.orgCheck,
    session: {
      amr: auth.amr,
      platformAdmin: auth.roles.includes('admin'),
      idHash: auth.sessionId,
    },
  } as OrgActor;
}
