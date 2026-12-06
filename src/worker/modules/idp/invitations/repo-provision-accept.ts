import type { EntitlementPreset } from '../../../../shared/contracts/entitlements.ts';
import { batch, type SqlValue, stmt } from '../../../platform/db.ts';
import { addOrgEntitlements } from '../../../platform/entitlements.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { auditStmtWhere } from '../../audit/repo.ts';
import type { AuditEntry } from '../../audit/types.ts';
import { platformCreatorLive } from '../repo-key-creator.ts';
import { platformById } from './repo-platform.ts';

// The platform invitation's accept: the secret and a strong session holding the invited address are the authority and
// the person holds no membership yet, so no grant principal exists. These are the reviewed raw writes of
// tools/authority-scope-allowlists.ts: one gate update the rest key on, fenced in SQL by the invitation being open, its
// creator still a live platform admin (or its key live), and the org still joinable; the batch rolls back whole.

/** Nothing paired; an existing org through its paired org invitation; or a new org made here, its slug chosen. */
export type AcceptOrg = { membershipId: string; staff: StaffLink | null } & (
  | { mode: 'existing'; orgId: string; invitationId: string }
  | {
      mode: 'new';
      orgId: string;
      slug: string;
      name: string;
      preset: string;
      invitationId: string;
      tokenHash: string;
      /** 0 for the asked slug, else the `-N` it took. */
      suffix: number;
    }
);

/** The scan staff row an org's accept also writes for the person: no PIN is usable until they set one. */
export interface StaffLink {
  id: string;
  name: string;
  /** An unusable value, never a PIN's hash. */
  pinHash: string;
}

export interface PlatformAccept {
  id: string;
  subject: string;
  /** The PassBook user, when the person signed in; null for the mailbox-only paths. */
  userId: string | null;
  email: string;
  groups: readonly string[];
  developer: boolean;
  support: boolean;
  personal: boolean;
  /** Also the Platform Admin grant, which selects every role (the Polaris ID group is added after the batch). */
  platformAdmin: boolean;
  /** The first org is the one `accepted_org_id` records. */
  orgs: readonly AcceptOrg[];
  /** Who the platform grants are by: the inviter, or the acceptor when no user invited. */
  grantedBy: string;
  memberIds: readonly string[];
  grantId: string;
  supportGrantId: string;
  personalGrantId: string;
  adminGrantId: string;
  now: number;
}

/** The batch's own refusals: the closing check, or a second membership for one invitation (a trigger). */
const landedNot = (error: unknown) =>
  error instanceof Error &&
  /malformed JSON|UNIQUE constraint failed: org_memberships\.invitation_id/i.test(
    `${error.message} ${String(error.cause)}`,
  );

/** A slug another org took between the choice and the batch: the caller picks the next one. */
export const slugRaced = (error: unknown) =>
  error instanceof Error &&
  /UNIQUE constraint failed: orgs\.slug/i.test(`${error.message} ${String(error.cause)}`);

/** The invitation `p` is still open, its creator still holds what it held, and the org can still be joined. */
function openSql(a: PlatformAccept) {
  // A demoted, disabled or drifted creator's invitations grant nothing; nor does a dead key's.
  const live = platformCreatorLive('p', a.now);
  const sql = [
    'p.id = ? AND p.accepted_at IS NULL AND p.revoked_at IS NULL AND p.claim_until > ?',
    live.sql,
  ];
  const params: SqlValue[] = [a.id, a.now, ...live.params];
  if (a.userId) {
    sql.push(`EXISTS (SELECT 1 FROM users u JOIN user_emails e ON e.user_id = u.id
      WHERE u.id = ? AND u.status = 'active' AND e.email = p.email)`);
    params.push(a.userId);
  }
  for (const org of a.orgs) {
    if (org.mode !== 'existing') continue;
    sql.push(`EXISTS (SELECT 1 FROM org_invitations i JOIN orgs o ON o.id = i.org_id
      WHERE (i.id = p.org_invitation_id
          OR EXISTS (SELECT 1 FROM json_each(p.more_orgs) j WHERE json_extract(j.value, '$.invitationId') = i.id))
        AND i.id = ? AND i.revoked_at IS NULL AND i.accepted_at IS NULL
        AND i.expires_at > ? AND o.status = 'active' AND o.personal_user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM org_memberships x WHERE x.org_id = o.id AND x.user_id = ? AND x.revoked_at IS NULL))`);
    params.push(org.invitationId, a.now, a.userId ?? '');
  }
  return {
    sql: `EXISTS (SELECT 1 FROM platform_invitations p WHERE ${sql.join(' AND ')})`,
    params,
  };
}

/** The column order `addOrgEntitlements` writes per table; the sink binds by position, so a drift must stop here. */
export const ENTITLEMENT_COLUMNS: Record<string, readonly string[]> = {
  org_entitlements: ['org_id', 'preset', 'updated_at'],
  billing_accounts: ['org_id', 'payer_org_id', 'billable', 'created_at', 'updated_at'],
  billing_subscriptions: [
    'id',
    'org_id',
    'catalog_version',
    'plan_id',
    'interval',
    'status',
    'starts_at',
    'change_kind',
  ],
};

/** A programming-error invariant: values bind by position, so any other table or column order throws. */
export function assertEntitlementColumns(table: string, columns: readonly string[]): void {
  const pinned = ENTITLEMENT_COLUMNS[table];
  if (!pinned || pinned.join() !== columns.join())
    throw new Error(`addOrgEntitlements changed its ${table} columns: ${columns.join()}`);
}

/** The org insert alone: it goes first, as the gate update must name it. */
function newOrgInsert(ctx: ServiceContext, a: PlatformAccept, open: ReturnType<typeof openSql>) {
  return a.orgs.flatMap((o) =>
    o.mode !== 'new'
      ? []
      : [
          stmt(
            ctx.env.DB,
            `INSERT INTO orgs (id, slug, name, status, default_identity_id, branding, created_at, updated_at)
       SELECT ?, ?, ?, 'active', NULL, '{}', ?, ? WHERE (${open.sql})`,
            [o.orgId, o.slug, o.name, a.now, a.now, ...open.params],
          ),
        ],
  );
}

/** The rows every org insert writes (`addOrgEntitlements`), each fenced on the gate mark and on the org made here. */
function newOrgRows(ctx: ServiceContext, a: PlatformAccept, gateParams: SqlValue[]) {
  const db = ctx.env.DB;
  // The gate mark: this accept's update of the invitation row, as in `acceptPlatform`.
  const gate = `EXISTS (SELECT 1 FROM platform_invitations WHERE id = ? AND accepted_subject = ? AND accepted_at = ?)`;
  const fence = `(${gate}) AND EXISTS (SELECT 1 FROM orgs WHERE id = ? AND created_at = ?)`;
  const rowSql: Record<string, string> = {
    org_entitlements: `INSERT INTO org_entitlements (org_id, preset, updated_at) SELECT ?, ?, ? WHERE ${fence}`,
    billing_accounts: `INSERT INTO billing_accounts (org_id, payer_org_id, billable, created_at, updated_at)
       SELECT ?, ?, ?, ?, ? WHERE ${fence}`,
    billing_subscriptions: `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${fence}`,
  };
  const rows: D1PreparedStatement[] = [];
  for (const o of a.orgs) {
    if (o.mode !== 'new') continue;
    const fenceParams = [...gateParams, o.orgId, a.now];
    addOrgEntitlements(
      {
        insertSelect: (table, columns, values) => {
          assertEntitlementColumns(table, columns);
          rows.push(stmt(db, rowSql[table] ?? '', [...values, ...fenceParams]));
        },
      },
      ctx.ids,
      o.orgId,
      o.preset as EntitlementPreset,
      a.now,
    );
  }
  return rows;
}

/**
 * Accepts in one batch. A new org goes first (the accepted row must name it), under the same open check as the gate;
 * the gate update sets `accepted_at` with `accepted_org_id`; groups, the developer, support and personal grants, the
 * paired org invitation's accept or the new org's admin invitation, the membership and the audit rows key on the gate;
 * a last statement stops the batch when an org was made or wanted and its membership is missing. True when it landed.
 */
export async function acceptPlatform(ctx: ServiceContext, a: PlatformAccept): Promise<boolean> {
  const db = ctx.env.DB;
  const open = openSql(a);
  const gate = `EXISTS (SELECT 1 FROM platform_invitations WHERE id = ? AND accepted_subject = ? AND accepted_at = ?)`;
  const gateParams = [a.id, a.subject, a.now];
  const after = (sql: string, params: SqlValue[]) =>
    stmt(db, `${sql} WHERE ${gate}`, [...params, ...gateParams]);
  const grant = (role: string, id: string) =>
    stmt(
      db,
      `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at)
       SELECT ?, ?, ?, ?, ? WHERE ${gate}
         AND NOT EXISTS (SELECT 1 FROM platform_role_grants WHERE user_id = ? AND role = ? AND revoked_at IS NULL)`,
      [id, a.userId, role, a.grantedBy, a.now, ...gateParams, a.userId, role],
    );
  const audit = (entry: AuditEntry) => auditStmtWhere(db, ctx, entry, gate, gateParams);
  const userAudit = (orgId: string, action: string, targetType: string, targetId: string) =>
    audit({
      orgId,
      actorType: 'user',
      actorId: a.userId ?? undefined,
      action,
      targetType,
      targetId,
    });
  const provision = a.support || a.orgs.length > 0 || a.platformAdmin;
  const statements = [
    ...newOrgInsert(ctx, a, open),
    stmt(
      db,
      `UPDATE platform_invitations SET accepted_at = ?, accepted_subject = ?, accepted_org_id = ?
       WHERE id = ? AND (${open.sql})`,
      [a.now, a.subject, a.orgs[0]?.orgId ?? null, a.id, ...open.params],
    ),
    ...newOrgRows(ctx, a, gateParams),
    ...a.groups.map((key, i) =>
      stmt(
        db,
        `INSERT INTO idp_group_members (id, group_key, subject, user_id, source, platform_invitation_id, created_at)
         SELECT ?, ?, ?, ?, 'invitation', ?, ? WHERE ${gate}
           AND EXISTS (SELECT 1 FROM idp_groups g WHERE g.key = ? AND g.deleted_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM idp_group_members m
                           WHERE m.group_key = ? AND m.subject = ? AND m.removed_at IS NULL)`,
        [a.memberIds[i], key, a.subject, a.userId, a.id, a.now, ...gateParams, key, key, a.subject],
      ),
    ),
    ...(a.userId && a.developer && !a.platformAdmin ? [grant('developer', a.grantId)] : []),
    ...(a.userId && a.support ? [grant('support', a.supportGrantId)] : []),
    ...(a.userId && a.personal ? [grant('personal', a.personalGrantId)] : []),
    ...(a.userId && a.platformAdmin ? [grant('platform_admin', a.adminGrantId)] : []),
    ...(a.userId && a.platformAdmin
      ? [
          // Only when this accept wrote the grant: an admin accepting again changes nothing.
          auditStmtWhere(
            db,
            ctx,
            {
              actorType: 'user',
              actorId: a.userId,
              action: 'idp.platform_admin_grant',
              targetType: 'user',
              targetId: a.userId,
              detail: { via: 'invitation', invitationId: a.id, grantedBy: a.grantedBy },
            },
            `${gate} AND EXISTS (SELECT 1 FROM platform_role_grants WHERE id = ?)`,
            [...gateParams, a.adminGrantId],
          ),
        ]
      : []),
    ...a.orgs.flatMap((o) => [
      ...(o.mode === 'existing'
        ? [
            stmt(
              db,
              `UPDATE org_invitations SET accepted_at = ?
             WHERE id = ? AND revoked_at IS NULL AND accepted_at IS NULL AND ${gate}`,
              [a.now, o.invitationId, ...gateParams],
            ),
          ]
        : [
            after(
              `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
             SELECT ?, ?, ?, '["org_admin"]', ?, ?, ?, ?`,
              [o.invitationId, o.orgId, a.email, o.tokenHash, a.now, a.now, a.now],
            ),
          ]),
      stmt(
        db,
        `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at, joined_at)
             SELECT ?, i.org_id, ?, i.id, i.roles, ?, ? FROM org_invitations i
             WHERE i.id = ? AND i.accepted_at = ? AND ${gate}`,
        [o.membershipId, a.userId, a.now, a.now, o.invitationId, a.now, ...gateParams],
      ),
      ...(o.staff && a.userId
        ? [
            stmt(
              db,
              `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, pin_reset_required, user_id, created_by, created_at, updated_at)
             SELECT ?, ?, ?, 'door', ?, ?, 1, ?, ?, ?, ? WHERE ${gate}
               AND EXISTS (SELECT 1 FROM org_memberships m WHERE m.id = ? AND m.org_id = ? AND m.user_id = ?)`,
              [
                o.staff.id,
                o.orgId,
                o.staff.name,
                o.staff.pinHash,
                a.now,
                a.userId,
                a.grantedBy || null,
                a.now,
                a.now,
                ...gateParams,
                o.membershipId,
                o.orgId,
                a.userId,
              ],
            ),
          ]
        : []),
      ...(o.mode === 'new'
        ? [
            audit({
              orgId: o.orgId,
              actorType: 'system',
              action: 'org.create',
              targetType: 'org',
              targetId: o.orgId,
              detail: { slug: o.slug, preset: o.preset, via: 'provision' },
            }),
          ]
        : []),
      userAudit(o.orgId, 'org_invitation.accept', 'org_invitation', o.invitationId),
      userAudit(o.orgId, 'org_membership.create', 'org_membership', o.membershipId),
    ]),
    audit({
      actorType: 'system',
      action: provision ? 'idp.provision_accept' : 'idp.invite_platform',
      targetType: 'platform_invitation',
      targetId: a.id,
      detail: {
        ...(!provision && { op: 'accept' }),
        groups: a.groups.length,
        developer: a.developer,
        ...(a.support && { support: true }),
        ...(a.personal && { personal: true }),
        ...(a.platformAdmin && { platformAdmin: true }),
        ...(a.orgs.length > 0 && {
          orgs: a.orgs.map((o) => ({
            org: o.mode,
            orgId: o.orgId,
            ...(o.staff && { staff: true }),
            ...(o.mode === 'new' && { suffix: o.suffix }),
          })),
        }),
      },
    }),
    // json('{') is malformed: the error rolls the whole batch back when a made or wanted org lacks its membership.
    ...a.orgs.map((o) =>
      stmt(
        db,
        `SELECT json('{') WHERE (${gate} AND NOT EXISTS (SELECT 1 FROM org_memberships m
                WHERE m.id = ? AND m.invitation_id = ? AND m.org_id = ?))
              OR (EXISTS (SELECT 1 FROM orgs WHERE id = ? AND created_at = ?) AND NOT ${gate})`,
        [...gateParams, o.membershipId, o.invitationId, o.orgId, o.orgId, a.now, ...gateParams],
      ),
    ),
  ];
  try {
    await batch(db, statements);
  } catch (error) {
    if (landedNot(error)) return false;
    throw error;
  }
  const row = await platformById(db, a.id, a.now);
  return row?.accepted_subject === a.subject && row.accepted_at === a.now;
}
