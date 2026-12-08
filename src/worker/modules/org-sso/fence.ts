import type { ServiceContext } from '../../platform/service-context.ts';
import { enforcedExempt } from './repo-fence.ts';

/** What the org access choke points know of the request's session: enough to apply the enforce fence. */
export interface FenceSession {
  readonly amr: string;
  readonly platformAdmin: boolean;
  readonly idHash: string;
}

type UseHook = (
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  idHash: string,
) => Promise<void>;
let onExemptionUse: UseHook | undefined;

/**
 * The record of an exemption's first use (audit row, mail) needs the audit and mail modules, which import the
 * org access points that call this fence. The recorder registers itself here (`fence-use.ts`) to keep the
 * import graph acyclic. Until it has, an exempt session is fenced like any other: closed, not open.
 */
export function setExemptionUseHook(hook: UseHook): void {
  onExemptionUse = hook;
}

/**
 * True when `orgId` is enforced and this session may not reach it: the org does not exist for it. Org sign-on
 * sessions are fenced by their own scope, platform admins pass, and an exempt org admin passes on a Polaris ID
 * session, where the first use of the session is recorded, audited and mailed to the org admins.
 */
export async function orgFenced(
  ctx: ServiceContext,
  userId: string,
  session: FenceSession | undefined,
  orgId: string,
): Promise<boolean> {
  if (!session || session.amr === 'org_sso' || session.platformAdmin) return false;
  const verdict = await enforcedExempt(ctx.env.DB, orgId, userId);
  if (!verdict) return false;
  if (!verdict.exempt || session.amr !== 'oidc' || !onExemptionUse) return true;
  await onExemptionUse(ctx, orgId, userId, session.idHash);
  return false;
}
