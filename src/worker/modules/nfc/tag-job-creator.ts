import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { TenantPassWrite } from '../passes/http.ts';

/** What a job keeps of its creator's authority (`creator_epoch`), for CW-S2 to prove again and for the lapse check. */
export type CreatorEpoch =
  | {
      kind: 'session';
      membershipId: string;
      userId: string;
      roles: string[];
      /** An org admin or a platform admin: may open retained passwords like a Manager (§4.1). */
      admin?: boolean;
      orgAccessRevision: number;
      userAccessRevision: number;
    }
  | { kind: 'api_key'; keyId: string; scope: string; orgAccessRevision: number };

export function creatorEpochOf(a: TenantPassWrite): CreatorEpoch {
  return a.kind === 'session'
    ? {
        kind: 'session',
        membershipId: a.membershipId,
        userId: a.userId,
        roles: [...a.roles],
        admin: a.sessionRoles.includes('admin'),
        orgAccessRevision: a.orgAccessRevision,
        userAccessRevision: a.userAccessRevision ?? 0,
      }
    : { kind: 'api_key', keyId: a.keyId, scope: a.scope, orgAccessRevision: a.orgAccessRevision };
}

/** The audit actor of a job's creator: the user, or the key by its own id. */
export const creatorAuditActor = (a: TenantPassWrite) =>
  a.kind === 'session'
    ? ({ actorType: 'user', actorId: a.userId } as const)
    : ({ actorType: 'api_key', actorId: a.keyId } as const);

/** §4.1 (a): a person with `scanning:manage`, `org:manage` or admin; never a key. */
export function creatorMayOpenForeign(epochJson: string): boolean {
  try {
    const e = JSON.parse(epochJson) as CreatorEpoch;
    return (
      e.kind === 'session' &&
      (e.admin === true ||
        e.roles.some((r) =>
          ((ROLE_GRANTS as Record<string, readonly string[] | undefined>)[r] ?? []).some(
            (g) => g === 'scanning:manage' || g === 'org:manage',
          ),
        ))
    );
  } catch {
    return false;
  }
}
