import type { EntitlementPreset } from '../../../../shared/contracts/entitlements.ts';
import { batch, type SqlValue, stmt } from '../../../platform/db.ts';
import { addOrgEntitlements } from '../../../platform/entitlements.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { auditStmtWhere } from '../../audit/repo.ts';
import type { AuditEntry } from '../../audit/types.ts';
import { platformById } from './repo-platform.ts';
import {
  type AcceptOrg,
  landedNot,
  openSql,
  type PlatformAccept,
  type StaffLink,
} from './repo-provision-open.ts';

// The platform invitation's accept: the secret and a strong session are the authority and the person holds no
// membership yet. Reviewed raw writes (tools/authority-scope-allowlists.ts): one gate update the rest key on, fenced
// in SQL by the open invitation, its live creator and a joinable org; the batch rolls back whole.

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

const STANDARD_ORG = `EXISTS (SELECT 1 FROM orgs WHERE id = ? AND kind = 'standard' AND status = 'active' AND personal_user_id IS NULL)`;
const LIVE_LINK = `EXISTS (SELECT 1 FROM scan_staff WHERE org_id = ? AND user_id = ? AND disabled_at IS NULL)`;
const STAFF_SLOT = `COALESCE((SELECT CASE json_type(v.value) WHEN 'null' THEN 1
    WHEN 'integer' THEN (SELECT COUNT(*) FROM scan_staff st WHERE st.org_id = ? AND st.disabled_at IS NULL AND st.practice = 0) < CAST(v.value AS INTEGER)
    ELSE 0 END FROM org_entitlement_values v WHERE v.org_id = ? AND v.key = 'scanning.staff'), 0)`;

/**
 * The staff link of one org, as R5's link leaves it: one live link per org and person (kept, no second row), a
 * standard org only, a `scanning.staff` seat, the lowest role, no usable PIN, a `scan_staff.link` audit row. At the
 * limit the link is skipped, the membership stands, and an `idp.provision_accept` row says so.
 */
function staffLink(
  ctx: ServiceContext,
  a: PlatformAccept,
  o: AcceptOrg,
  staff: StaffLink,
  gate: string,
  gateParams: SqlValue[],
): D1PreparedStatement[] {
  const db = ctx.env.DB;
  // A staff-only org has no membership: the guard is the gate, the org and the seat.
  const member =
    o.membershipId === null
      ? '1 = 1'
      : `EXISTS (SELECT 1 FROM org_memberships m WHERE m.id = ? AND m.org_id = ? AND m.user_id = ?)`;
  const memberParams = o.membershipId === null ? [] : [o.membershipId, o.orgId, a.userId];
  const written = `EXISTS (SELECT 1 FROM scan_staff WHERE id = ? AND org_id = ? AND user_id = ?)`;
  const entry = (
    action: string,
    targetType: string,
    targetId: string,
    detail: Record<string, unknown>,
  ): AuditEntry => ({
    orgId: o.orgId,
    actorType: 'user',
    actorId: a.userId ?? undefined,
    action,
    targetType,
    targetId,
    detail,
  });
  return [
    stmt(
      db,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, pin_reset_required, user_id, created_by, created_at, updated_at)
       SELECT ?, ?, ?, 'door', ?, ?, 1, ?, ?, ?, ? WHERE ${gate} AND ${member}
         AND ${STANDARD_ORG} AND NOT ${LIVE_LINK} AND ${STAFF_SLOT}`,
      [
        staff.id,
        o.orgId,
        staff.name,
        staff.pinHash,
        a.now,
        a.userId,
        a.grantedBy || null,
        a.now,
        a.now,
        ...gateParams,
        ...memberParams,
        o.orgId,
        o.orgId,
        a.userId,
        o.orgId,
        o.orgId,
      ],
    ),
    auditStmtWhere(
      db,
      ctx,
      entry('scan_staff.link', 'scan_staff', staff.id, { userId: a.userId, via: 'invitation' }),
      `${gate} AND ${written}`,
      [...gateParams, staff.id, o.orgId, a.userId],
    ),
    auditStmtWhere(
      db,
      ctx,
      entry('idp.provision_accept', 'platform_invitation', a.id, {
        staffSkipped: true,
        reason: 'limit',
      }),
      `${gate} AND ${member} AND ${STANDARD_ORG} AND NOT ${LIVE_LINK} AND NOT ${written}`,
      [...gateParams, ...memberParams, o.orgId, o.orgId, a.userId, staff.id, o.orgId, a.userId],
    ),
  ];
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
      [a.now, a.subject, a.orgs[0]?.invitationId ? a.orgs[0].orgId : null, a.id, ...open.params],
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
      ...(o.mode === 'existing' && o.invitationId !== null
        ? [
            stmt(
              db,
              `UPDATE org_invitations SET accepted_at = ?
             WHERE id = ? AND revoked_at IS NULL AND accepted_at IS NULL AND ${gate}`,
              [a.now, o.invitationId, ...gateParams],
            ),
          ]
        : o.mode === 'new'
          ? [
              after(
                `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
             SELECT ?, ?, ?, '["org_admin"]', ?, ?, ?, ?`,
                [o.invitationId, o.orgId, a.email, o.tokenHash, a.now, a.now, a.now],
              ),
            ]
          : []),
      ...(o.membershipId === null || o.invitationId === null
        ? []
        : [
            stmt(
              db,
              `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at, joined_at)
             SELECT ?, i.org_id, ?, i.id, i.roles, ?, ? FROM org_invitations i
             WHERE i.id = ? AND i.accepted_at = ? AND ${gate}`,
              [o.membershipId, a.userId, a.now, a.now, o.invitationId, a.now, ...gateParams],
            ),
          ]),
      ...(o.staff && a.userId ? staffLink(ctx, a, o, o.staff, gate, gateParams) : []),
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
      ...(o.membershipId === null || o.invitationId === null
        ? []
        : [
            userAudit(o.orgId, 'org_invitation.accept', 'org_invitation', o.invitationId),
            userAudit(o.orgId, 'org_membership.create', 'org_membership', o.membershipId),
          ]),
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
    ...a.orgs.flatMap((o) =>
      o.membershipId === null || o.invitationId === null
        ? []
        : [
            stmt(
              db,
              `SELECT json('{') WHERE (${gate} AND NOT EXISTS (SELECT 1 FROM org_memberships m
                WHERE m.id = ? AND m.invitation_id = ? AND m.org_id = ?))
              OR (EXISTS (SELECT 1 FROM orgs WHERE id = ? AND created_at = ?) AND NOT ${gate})`,
              [
                ...gateParams,
                o.membershipId,
                o.invitationId,
                o.orgId,
                o.orgId,
                a.now,
                ...gateParams,
              ],
            ),
          ],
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
