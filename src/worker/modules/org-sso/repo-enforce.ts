import type { ORG_SSO_STATES } from '../../../shared/contracts/org-sso.ts';
import { grant } from '../../platform/authority.ts';
import { exists, tenantSql } from '../../platform/authority-cond.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { revokeOrgSsoSessionsStmt } from '../auth/repo-sessions.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';

type State = (typeof ORG_SSO_STATES)[number];

const NOT_EXEMPT = (userCol: string) =>
  `NOT EXISTS (SELECT 1 FROM org_sso_exemptions x WHERE x.org_id = ?1 AND x.user_id = ${userCol})`;

export interface Transition {
  configId: string;
  orgId: string;
  version: number;
  from: readonly State[];
  to: State;
  /** Enforce and enable need a test newer than the last change to the config. */
  tested: boolean;
  /** End every org sign-on session of the org in the same batch. */
  endSessions: boolean;
}

/**
 * Moves the config one step, with its audit row and (when asked) the end of the org's sign-on sessions, in one batch.
 * `updated_at` stays put: it marks the last change to the config, and the test must be newer than it. True when moved.
 */
export async function transition(
  ctx: ServiceContext,
  t: Transition,
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const states = t.from.map(() => '?').join(', ');
  const results = await batch(db, [
    stmt(
      db,
      `UPDATE org_sso_configs SET state = ? WHERE id = ? AND version = ? AND state IN (${states})${
        t.tested ? ' AND tested_at IS NOT NULL AND tested_at >= updated_at' : ''
      }`,
      [t.to, t.configId, t.version, ...t.from],
    ),
    auditStmtWhere(db, ctx, audit, 'changes() > 0', []),
    ...(t.endSessions ? [revokeOrgSsoSessionsStmt(db, t.orgId, ctx.clock.now())] : []),
  ]);
  return (results[0]?.meta.changes ?? 0) > 0;
}

export interface Reach {
  keys: number;
  cliUsers: string[];
  memberSessions: number;
  ssoSessions: number;
}

/** What turning enforcement on will end, for the confirmation and the audit row. Exempt members and admins keep theirs. */
export async function reach(db: D1Database, orgId: string): Promise<Reach> {
  const keys = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM api_keys k JOIN org_memberships m ON m.id = k.membership_id
     WHERE k.org_id = ?1 AND k.kind = 'personal' AND k.created_scope_org IS NULL AND k.revoked_at IS NULL
       AND ${NOT_EXEMPT('m.user_id')}`,
    [orgId],
  );
  const cli = await all<{ user_id: string }>(
    db,
    `SELECT DISTINCT user_id FROM cli_sessions
     WHERE org_id = ?1 AND token_id IS NOT NULL AND token_revoked_at IS NULL AND ${NOT_EXEMPT('user_id')}`,
    [orgId],
  );
  const members = await first<{ n: number }>(db, memberSessionSql('SELECT COUNT(*) AS n'), [orgId]);
  const sso = await first<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM sessions WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL",
    [orgId],
  );
  return {
    keys: keys?.n ?? 0,
    cliUsers: cli.map((r) => r.user_id),
    memberSessions: members?.n ?? 0,
    ssoSessions: sso?.n ?? 0,
  };
}

/** Live sessions of non-exempt members that are not org sign-on and not platform admins: their Workbench tokens end. */
const memberSessionSql = (select: string) =>
  `${select} FROM sessions s JOIN org_memberships m ON m.user_id = s.user_id AND m.org_id = ?1 AND m.revoked_at IS NULL
   WHERE s.revoked_at IS NULL AND s.amr != 'org_sso' AND ${NOT_EXEMPT('s.user_id')}
     AND NOT EXISTS (SELECT 1 FROM json_each(s.roles) r WHERE r.value = 'admin')`;

/** Ends the Workbench member tokens of those sessions: the next mint carries a new generation. Sessions moved. */
export async function bumpMemberEpochs(
  db: D1Database,
  orgId: string,
  now: number,
): Promise<number> {
  const { changes } = await run(
    db,
    `INSERT INTO workbench_token_epochs (session_id_hash, generation, changed_at)
     ${memberSessionSql('SELECT s.id_hash, 1, ?2')} ON CONFLICT (session_id_hash)
     DO UPDATE SET generation = generation + 1, changed_at = excluded.changed_at`,
    [orgId, now],
  );
  return changes;
}

/** Members' personal and CLI keys made outside an org sign-on session; org integration keys stay. Keys revoked. */
export async function revokeMemberKeys(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  orgId: string,
  audit: AuditEntry,
): Promise<number> {
  const g = grant(ctx, {
    purpose: 'org.sso.enforce_keys',
    principal: tenantPrincipal(authority),
    checks: capabilityChecks(authority),
    target: orgId,
  });
  g.add(grantedAudit(g, ctx, audit, [exists('api_keys', { kind: 'personal', revoked_at: null })]));
  const update = g.update('api_keys', {
    set: { revoked_at: ctx.clock.now() },
    where: { kind: 'personal', created_scope_org: null, revoked_at: null },
    when: [
      tenantSql(
        `NOT EXISTS (SELECT 1 FROM org_memberships m JOIN org_sso_exemptions x ON x.user_id = m.user_id
           WHERE m.id = {row}.membership_id AND x.org_id = {org})`,
      ),
    ],
    returning: ['id'],
  });
  const results = await g.commit();
  return results[g.indexOf(update)]?.results.length ?? 0;
}
