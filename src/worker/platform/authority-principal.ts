import { joinCodeActorSql } from './authority-join-code.ts';
import { PERSONAL_ORG_PURPOSE } from './authority-personal.ts';
import { staffLinkActorSql } from './authority-staff-link.ts';
import type { SqlValue } from './db.ts';
import { keyHoldsScope, keyLive, withParams } from './repo-api-key-sql.ts';
import { consoleSessionSql, STRONG_AMR_SQL } from './repo-session-strength-sql.ts';

export type Mode = 'live' | 'test';
export type GrantScope = 'org' | 'org_mode' | 'platform';

/**
 * How a membership principal proves it is still acting. A synchronous request carries its session,
 * which must be live. Deferred work (queued mail, a scheduled broadcast) has no session by design
 * (Rule 4): it carries the org `access_revision` captured when it was queued.
 */
export type MembershipLiveness =
  | { via: 'session'; sessionIdHash: string; orgAccessRevision?: number }
  | {
      via: 'deferred';
      orgAccessRevision: number;
      /** The user's `access_revision` when the work was queued: a disable and re-enable cancels it. */
      userAccessRevision: number;
      /**
       * Deferred principals are for queue, cron and workflow code (a job context). A request context
       * names this flag to hold one, for work that outlives its session by design.
       */
      allowRequestContext?: true;
    };

/**
 * How a pass holder proves itself, evaluated in SQL against the pass row at commit. The org and mode are the
 * pass row's own. `session`: the live session of the current owner (self-remove). `verified_email`: an active
 * user who verified the pass's holder email, for a pass with no owner (attach). `device`: the credential
 * snapshot the serial resolved to (Apple personalize).
 */
export type HolderProof =
  | {
      via: 'session';
      userId: string;
      sessionIdHash: string;
      /** An unlink (no re-sign) holds while the org is not active. Without it the org must be active. */
      unlink?: true;
    }
  | { via: 'verified_email'; userId: string }
  | {
      via: 'device';
      identityId: string;
      serial: string;
      authToken: string;
      credentialGeneration: number;
    }
  /** The bearer link (`/p/{token}`): the stored token at its link and credential generation. */
  | { via: 'link'; downloadToken: string; linkGeneration: number; credentialGeneration: number };

/** Who acts. Ids come from the authenticated principal, never from the request body. */
export type Principal =
  | ({ kind: 'membership'; membershipId: string; mode?: Mode } & MembershipLiveness)
  | {
      kind: 'api_key';
      keyId: string;
      /** The scope this grant needs; the key must list it (`passes:write`). */
      scope: string;
      orgAccessRevision?: number;
      orgId?: string;
    }
  | { kind: 'scanner'; scannerId: string; credentialEpoch: number }
  | { kind: 'holder'; passId: string; proof: HolderProof }
  /**
   * A public join link (join-links design J1). Its actor row is the link: org and mode are the link's, it
   * acts while enabled, at this generation (a new link bumps it) and its org is active. It holds one purpose.
   */
  | { kind: 'join'; linkId: string; generation: number }
  /** A signed-in person filing or withdrawing their own data request in `orgId` (`authority-requester.ts`). */
  | { kind: 'requester'; userId: string; sessionIdHash: string; orgId: string }
  /** A person joining one scanning session as their linked staff row (`authority-staff-link.ts`); `mode` is the session's. */
  | {
      kind: 'staff_link';
      userId: string;
      sessionIdHash: string;
      orgId: string;
      staffId: string;
      /** The scanning session the person joins; the one session id their device row may carry. */
      scanningSessionId: string;
      mode: Mode;
    }
  /**
   * A device holding a live door join code, adding itself to that scanning session (`authority-join-code.ts`).
   * `codeId`, `sessionId` and `mode` come from the code row the service found by its hash; the actor row re-reads them.
   */
  | { kind: 'join_code'; codeId: string; orgId: string; sessionId: string; mode: Mode }
  | {
      kind: 'platform';
      userId: string;
      sessionIdHash: string;
      orgId?: string;
      mode?: Mode;
      /** Acts on a suspended org too; `grant` allows it for `org.member.revoke` alone (offboarding ends every membership). */
      inactiveOk?: true;
    }
  | {
      kind: 'system';
      job: string;
      orgId?: string;
      mode?: Mode;
      orgAccessRevision?: number;
      /** Terminal bookkeeping of a dead run (a stuck import): holds while the org is suspended. `jobGrant` allowlists the purposes. */
      inactiveOk?: true;
      /** Also a closed org (org-lifecycle purge): `jobGrant` allowlists the purposes. */
      closedOk?: true;
    };

export type HolderPrincipal = Extract<Principal, { kind: 'holder' }>;

/** Positional parameters collected in the order their `?` appear in the SQL text. */
export class Binds {
  readonly params: SqlValue[] = [];
  /** The principal is an API key, so statements and checks add its template limits (`authority-restrict.ts`). */
  readonly keyed?: boolean;
  constructor(keyed = false) {
    this.keyed = keyed;
  }
  bind(value: SqlValue): string {
    this.params.push(value);
    return '?';
  }
}

export function principalLabel(p: Principal): string {
  switch (p.kind) {
    case 'membership':
      return `membership:${p.membershipId}`;
    case 'api_key':
      return `api_key:${p.keyId}`;
    case 'scanner':
      return `scanner:${p.scannerId}`;
    case 'holder':
      return p.proof.via === 'device' || p.proof.via === 'link'
        ? `${p.proof.via}:${p.passId}`
        : `holder:${p.proof.userId}`;
    case 'join':
      return `join:${p.linkId}`;
    case 'requester':
      return `requester:${p.userId}`;
    case 'staff_link':
      return `staff_link:${p.userId}`;
    case 'join_code':
      return `join_code:${p.codeId}`;
    case 'platform':
      return `platform:${p.userId}`;
    case 'system':
      return `system:${p.job}`;
  }
}

const flag = (cond: string) => `CASE WHEN ${cond} THEN 1 ELSE 0 END`;

const adminSession = (
  b: Binds,
  now: number,
  idHash: string,
  userId: string,
  /** `platform.org.personal` alone also takes a `personal` session. */
  personal: boolean,
) =>
  // STRONG only: platform and personal-org actions need an admin role, which an org sign-on session never carries.
  `EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id_hash = ${b.bind(idHash)} AND s.user_id = ${b.bind(userId)} AND u.status = 'active'
      AND s.revoked_at IS NULL AND s.expires_at > ${b.bind(now)} AND s.idle_expires_at > ${b.bind(now)}
      AND s.amr IN ${STRONG_AMR_SQL}
      AND json_type(s.roles) = 'array'
      AND EXISTS (SELECT 1 FROM json_each(s.roles) r WHERE r.type = 'text' AND r.value IN ('admin'${personal ? `, 'personal'` : ''})))`;

/**
 * A developer org never holds Live (PX7): a person or a key acting in it in Live mode is not a live actor.
 * `modeSql` is the request mode (membership, which may be unnamed) or the key's own.
 */
export const developerTestOnly = (orgAlias: string, modeSql: string) =>
  `(${orgAlias}.kind IS NOT 'developer' OR COALESCE(${modeSql}, 'test') != 'live')`;

const orgOk = (b: Binds, revision: number | undefined) =>
  revision === undefined
    ? `o.status = 'active'`
    : `o.status = 'active' AND o.access_revision = ${b.bind(revision)}`;

function holderProof(proof: HolderProof, now: number, b: Binds): string {
  switch (proof.via) {
    case 'session':
      // An org sign-on session (`scope_org_id`) never proves a holder's passes.
      return `p.owner_user_id = ${b.bind(proof.userId)} AND EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id_hash = ${b.bind(proof.sessionIdHash)} AND s.user_id = p.owner_user_id AND u.status = 'active'
          AND s.revoked_at IS NULL AND s.expires_at > ${b.bind(now)} AND s.idle_expires_at > ${b.bind(now)}
          AND s.scope_org_id IS NULL)`;
    case 'verified_email':
      // The attach contract: a live pass only. Ended ones are listed read-only (me/repo-ended.ts).
      return `p.owner_user_id IS NULL AND p.status = 'active' AND p.removed_at IS NULL AND p.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM users u JOIN user_emails e ON e.user_id = u.id
          WHERE u.id = ${b.bind(proof.userId)} AND u.status = 'active' AND e.email = p.holder_email)
        AND NOT EXISTS (SELECT 1 FROM pass_attach_blocks blk WHERE blk.pass_id = p.id AND blk.user_id = ${b.bind(proof.userId)})`;
    case 'device':
      return `p.identity_id = ${b.bind(proof.identityId)} AND p.serial = ${b.bind(proof.serial)}
        AND p.auth_token = ${b.bind(proof.authToken)} AND p.credential_generation = ${b.bind(proof.credentialGeneration)}
        AND p.status = 'active'`;
    case 'link':
      return `p.download_token = ${b.bind(proof.downloadToken)} AND p.link_generation = ${b.bind(proof.linkGeneration)}
        AND p.credential_generation = ${b.bind(proof.credentialGeneration)} AND p.status = 'active' AND p.removed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')`;
  }
}

/**
 * The CTE body that resolves a principal to `org_id, mode, actor_ok, org_ok`. It returns no row when
 * the principal or its org target is missing. The org and mode always come from a row the check
 * joins (membership, key, scanner, or the org target of a platform or system actor).
 */
/** `inactiveOk` and a requester are for grants only: a read fence never widens to a suspended org or a session. */
export function assertNoInactiveOk(p: Principal): void {
  if (p.kind === 'requester' || p.kind === 'staff_link' || p.kind === 'join_code')
    throw new Error('A requester, staff link or join code principal holds grants, not reads.');
  if (p.kind === 'platform' && p.inactiveOk)
    throw new Error('inactiveOk is for grants, not reads.');
}

export function actorSql(p: Principal, now: number, b: Binds, purpose?: string): string {
  switch (p.kind) {
    case 'membership': {
      const mode = b.bind(p.mode ?? null);
      const session =
        p.via === 'session'
          ? ` AND EXISTS (SELECT 1 FROM sessions s WHERE s.id_hash = ${b.bind(p.sessionIdHash)}
            AND s.user_id = m.user_id AND s.revoked_at IS NULL AND s.expires_at > ${b.bind(now)}
            AND s.idle_expires_at > ${b.bind(now)} AND ${consoleSessionSql('s', b.bind(now), 'm.org_id')})`
          : '';
      const userEpoch =
        p.via === 'deferred' ? ` AND u.access_revision = ${b.bind(p.userAccessRevision)}` : '';
      const noLive = developerTestOnly('o', b.bind(p.mode ?? null));
      const org = orgOk(b, p.orgAccessRevision);
      return `SELECT m.org_id AS org_id, ${mode} AS mode,
        ${flag(`m.revoked_at IS NULL AND u.status = 'active'${session}${userEpoch} AND ${noLive}`)} AS actor_ok,
        ${flag(org)} AS org_ok, NULL AS limit_key
        FROM org_memberships m JOIN users u ON u.id = m.user_id JOIN orgs o ON o.id = m.org_id
        WHERE m.id = ${b.bind(p.membershipId)}`;
    }
    case 'api_key': {
      // A key with no org (platform key) may name the org it acts on; an org-bound key may only name its own.
      const named = p.orgId ?? null;
      const orgCol = `COALESCE(k.org_id, ${b.bind(named)})`;
      // No named org: nothing to compare, so the term is left out.
      const live = `${withParams(b.params, keyLive('k', now, true))}${
        named === null ? '' : `\n        AND (k.org_id IS NULL OR k.org_id = ${b.bind(named)})`
      }
        AND (k.org_id IS NOT NULL OR o.personal_user_id IS NULL)
        AND ${withParams(b.params, keyHoldsScope('k', p.scope))}
        AND ${developerTestOnly('o', 'k.mode')}`;
      const orgNone = `COALESCE(k.org_id, ${b.bind(named)}) IS NULL`;
      const org = orgOk(b, p.orgAccessRevision);
      return `SELECT ${orgCol} AS org_id, k.mode AS mode, ${flag(live)} AS actor_ok,
        ${flag(`${orgNone} OR (${org})`)} AS org_ok, IIF(k.restricted, k.id, NULL) AS limit_key
        FROM api_keys k LEFT JOIN orgs o ON o.id = COALESCE(k.org_id, ${b.bind(named)}) WHERE k.id = ${b.bind(p.keyId)}`;
    }
    case 'scanner': {
      const live = `sc.revoked_at IS NULL AND (sc.expires_at IS NULL OR sc.expires_at > ${b.bind(now)})
        AND sc.credential_epoch = ${b.bind(p.credentialEpoch)} AND ${developerTestOnly('o', 'sc.mode')}`;
      return `SELECT sc.org_id AS org_id, sc.mode AS mode, ${flag(live)} AS actor_ok,
        ${flag(`o.status = 'active'`)} AS org_ok, NULL AS limit_key
        FROM scanners sc JOIN orgs o ON o.id = sc.org_id WHERE sc.id = ${b.bind(p.scannerId)}`;
    }
    case 'holder': {
      const live = `${holderProof(p.proof, now, b)} AND p.deleted_at IS NULL AND p.test_data_quarantined = 0`;
      // Only an unlink drops the pass from the account without re-signing it, which a
      // suspended org cannot refuse. Every other holder grant needs an active org.
      const org = p.proof.via === 'session' && p.proof.unlink ? '1' : flag(`o.status = 'active'`);
      return `SELECT p.org_id AS org_id, p.mode AS mode, ${flag(live)} AS actor_ok,
        ${org} AS org_ok, NULL AS limit_key
        FROM passes p JOIN orgs o ON o.id = p.org_id WHERE p.id = ${b.bind(p.passId)}`;
    }
    case 'requester': {
      // The session's user must be active; the org stays reachable while suspended, as a withdraw always was.
      const live = `EXISTS (SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id_hash = ${b.bind(p.sessionIdHash)} AND s.user_id = ${b.bind(p.userId)} AND u.status = 'active'
          AND s.revoked_at IS NULL AND s.expires_at > ${b.bind(now)} AND s.idle_expires_at > ${b.bind(now)}
          AND (s.scope_org_id IS NULL OR s.scope_org_id = o.id))`;
      return `SELECT o.id AS org_id, NULL AS mode, ${flag(live)} AS actor_ok,
        ${flag(`o.status IN ('active', 'suspended')`)} AS org_ok, NULL AS limit_key
        FROM orgs o WHERE o.id = ${b.bind(p.orgId)}`;
    }
    case 'staff_link':
      return staffLinkActorSql(p, now, b);
    case 'join_code':
      return joinCodeActorSql(p, now, b, developerTestOnly);
    case 'join': {
      const live = `jl.enabled = 1 AND jl.generation = ${b.bind(p.generation)} AND ${developerTestOnly('o', 'jl.mode')}`;
      return `SELECT jl.org_id AS org_id, jl.mode AS mode, ${flag(live)} AS actor_ok,
        ${flag(`o.status = 'active'`)} AS org_ok, NULL AS limit_key
        FROM join_links jl JOIN orgs o ON o.id = jl.org_id WHERE jl.id = ${b.bind(p.linkId)}`;
    }
    case 'platform':
    case 'system': {
      const mode = b.bind(p.mode ?? null);
      const actor =
        p.kind === 'platform'
          ? adminSession(b, now, p.sessionIdHash, p.userId, purpose === PERSONAL_ORG_PURPOSE)
          : '1 = 1';
      // A platform or system principal that names an org acts on it only while the org is active.
      if (p.orgId === undefined)
        return `SELECT NULL AS org_id, ${mode} AS mode, ${flag(actor)} AS actor_ok, 1 AS org_ok, NULL AS limit_key`;
      const noLive = developerTestOnly('o', b.bind(p.mode ?? null));
      const closed = `(o.status = 'deleted' AND o.purge_started_at IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))`;
      const inactive = () =>
        `(o.status IN ('active', 'suspended')${p.kind === 'system' && p.orgAccessRevision !== undefined ? ` AND o.access_revision = ${b.bind(p.orgAccessRevision)}` : ''})`;
      // closedOk adds a started purge to what inactiveOk allows; alone it allows only that.
      const org =
        p.kind === 'system' && p.closedOk
          ? p.inactiveOk
            ? `${inactive()} OR ${closed}`
            : closed
          : p.inactiveOk
            ? inactive()
            : orgOk(b, p.kind === 'system' ? p.orgAccessRevision : undefined);
      return `SELECT o.id AS org_id, ${mode} AS mode, ${flag(`${actor} AND ${noLive}`)} AS actor_ok, ${flag(org)} AS org_ok, NULL AS limit_key
        FROM orgs o WHERE o.id = ${b.bind(p.orgId)}`;
    }
  }
}

/** The reason when the actor CTE returned no row. */
export function missingReason(p: Principal): 'org' | 'actor' {
  return (p.kind === 'platform' || p.kind === 'system') && p.orgId !== undefined ? 'org' : 'actor';
}
