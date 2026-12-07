import type { EntitlementPreset } from '../../../shared/contracts/entitlements.ts';
import { callerPrincipal, type PlatformCaller } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { epochIs } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { addOrgEntitlements } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { getOrgRow, type OrgRow } from './repo.ts';

/** Tenant writes are bound to the exact session and membership captured for this org. */
export type OrgWriteAuthority = Extract<TenantPassWrite, { kind: 'session' }>;

/**
 * One org edit derived from a read: it commits only while the org's `config_revision` is still the one
 * read (409 `SETTINGS_CHANGED`, not 403) and while the actor is live and holds `org:manage`. Access
 * (`access_revision`) does not move with an edit, so a concurrent branding or settings save never fails
 * an unrelated request. Status is never an edit: it moves only through `moveOrgStatusAsAdmin`. Returns
 * null when the org is gone or the capability is not `org:manage`.
 */
async function writeOrg(
  ctx: ServiceContext,
  id: string,
  configRevision: number,
  columns: Record<string, string | null>,
  now: number,
  authority: OrgWriteAuthority | TenantPassWrite,
): Promise<OrgRow | null> {
  if (authority.orgId !== id) return null;
  // A key may only write through the brand kit's own scope; a session needs org:manage.
  if (
    authority.kind === 'session'
      ? authority.capability !== 'org:manage'
      : authority.scope !== 'brand:manage'
  )
    return null;
  const g = grant(ctx, {
    purpose: 'org.org.update',
    principal: tenantPrincipal(authority),
    target: id,
    checks: [
      ...capabilityChecks(authority),
      epochIs('orgs', id, 'config_revision', configRevision),
    ],
    codes: { config: 'SETTINGS_CHANGED' },
  });
  g.update('orgs', { set: { ...columns, updated_at: maxNow(now) }, where: {}, returning: ['id'] });
  const [result] = await g.commit();
  return result?.results.length ? getOrgRow(ctx.env.DB, id) : null;
}

type OrgEdit = Pick<
  OrgRow,
  'id' | 'slug' | 'name' | 'default_identity_id' | 'branding' | 'config_revision'
> & { updated_at: number };

export function updateOrgRow(
  ctx: ServiceContext,
  row: OrgEdit,
  authority: OrgWriteAuthority,
): Promise<OrgRow | null> {
  const { slug, name, default_identity_id, branding } = row;
  return writeOrg(
    ctx,
    row.id,
    row.config_revision,
    { slug, name, default_identity_id, branding },
    row.updated_at,
    authority,
  );
}

/** Replaces only the branding of `before`. Same CAS and authority as `updateOrgRow`. */
export function saveOrgBranding(
  ctx: ServiceContext,
  before: OrgRow,
  branding: string,
  now: number,
  authority: OrgWriteAuthority,
): Promise<OrgRow | null> {
  return writeOrg(ctx, before.id, before.config_revision, { branding }, now, authority);
}

/** The brand kit's write: a session with `org:manage` or a key with `brand:manage`. */
export function saveOrgBrandKit(
  ctx: ServiceContext,
  before: OrgRow,
  branding: string,
  now: number,
  authority: TenantPassWrite,
): Promise<OrgRow | null> {
  return writeOrg(ctx, before.id, before.config_revision, { branding }, now, authority);
}

/** A platform admin's live session: the principal of a personal org and of the creator's membership. */
export interface OrgAdmin {
  userId: string;
  sessionId: string;
}

/**
 * `platform.org.create`: commits only while the admin session is live. The org and its entitlements row
 * (its preset, design-multi-tenancy.md section 2.2) are one batch: an org never exists without one.
 */
export async function insertOrgAsAdmin(
  ctx: ServiceContext,
  row: Omit<OrgRow, 'config_revision' | 'personal_user_id'>,
  admin: PlatformCaller,
  preset: EntitlementPreset,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.org.create',
    principal: callerPrincipal(admin),
    target: row.id,
  });
  g.insertSelect(
    'orgs',
    ['id', 'slug', 'name', 'status', 'default_identity_id', 'branding', 'created_at', 'updated_at'],
    [
      row.id,
      row.slug,
      row.name,
      row.status,
      row.default_identity_id,
      row.branding,
      row.created_at,
      row.updated_at,
    ],
  );
  addOrgEntitlements(g, ctx.ids, row.id, preset, row.updated_at);
  await g.commit();
}

/**
 * `platform.org.status` / `platform.org.delete`: the org moves from the status the caller read, while the
 * admin session is live. Scheduled broadcasts are cancelled by the `orgs_inactive_cancels_broadcasts` trigger.
 * False when the org was no longer in `from`.
 */
export async function moveOrgStatusAsAdmin(
  ctx: ServiceContext,
  id: string,
  from: OrgRow['status'],
  to: OrgRow['status'],
  admin: PlatformCaller,
  /** Committed in the same batch, and only if the status moved. */
  audit?: AuditEntry,
): Promise<boolean> {
  const g = grant(ctx, {
    purpose: to === 'deleted' ? 'platform.org.delete' : 'platform.org.status',
    principal: callerPrincipal(admin),
    target: id,
  });
  g.update('orgs', {
    set: {
      status: to,
      ...(to === 'deleted' ? { default_identity_id: null } : {}),
      updated_at: maxNow(ctx.clock.now()),
    },
    where: { id, status: from },
    returning: ['id'],
  });
  if (to !== 'active')
    g.update('sessions', {
      set: { revoked_at: ctx.clock.now() },
      where: { scope_org_id: id, revoked_at: null },
      when: [exists('orgs', { id, status: to })],
    });
  if (audit) grantedAudit(g, ctx, audit, [exists('orgs', { id, status: to })]);
  const [result] = await g.commit();
  return (result?.results.length ?? 0) > 0;
}
