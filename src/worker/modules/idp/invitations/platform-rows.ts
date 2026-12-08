import type { PlatformInvitationOrgInput } from '../../../../shared/contracts/platform-invitations.ts';
import type { Actor } from '../../../platform/actor.ts';
import { AppError, ConflictError, UnavailableError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { idpReady } from '../../dev-access/availability.ts';
import { idpClient, idpConfigured } from '../client.ts';
import { checkProvisionOrg, type PreparedOrg, undoProvisionOrg } from './provision-org.ts';
import { type PlatformRow, revokePlatform } from './repo-platform.ts';
import { moreOrgsOf, type NewOrgSpec, platformOrgs } from './repo-platform-row.ts';
import { withdrawSetups } from './withdraw.ts';

/** The org choices a stored row stands for, to check and write again. */
export function orgsOfRow(row: PlatformRow): PlatformInvitationOrgInput[] {
  const head: PlatformInvitationOrgInput[] = [];
  if (row.org_invitation_id !== null || row.new_org !== null) {
    const org = platformOrgs(row)[0];
    if (org) {
      const spec = JSON.parse(row.new_org ?? '{}') as NewOrgSpec;
      head.push(
        org.mode === 'existing' && org.id
          ? { mode: 'existing', orgId: org.id, roles: org.roles, staff: org.staff }
          : {
              mode: 'new',
              name: spec.name,
              slug: spec.slug,
              preset: spec.preset as never,
              staff: org.staff,
            },
      );
    }
  }
  return [
    ...head,
    ...moreOrgsOf(row).map(
      (o): PlatformInvitationOrgInput =>
        o.mode === 'existing'
          ? { mode: 'existing', orgId: o.orgId, roles: o.roles, staff: o.staff }
          : { mode: 'new', name: o.name, slug: o.slug, preset: o.preset as never, staff: o.staff },
    ),
  ];
}

/** Ends the row and its paired org invitation, and withdraws its setups. True when the row was open. */
export async function endRow(
  ctx: ServiceContext,
  actor: Actor,
  row: PlatformRow,
): Promise<boolean> {
  if (!(await revokePlatform(ctx.env.DB, row.id, ctx.clock.now()))) return false;
  await undoProvisionOrg(ctx, actor, row.org_invitation_org, row.org_invitation_id);
  for (const o of moreOrgsOf(row))
    if (o.mode === 'existing' && o.invitationId)
      await undoProvisionOrg(ctx, actor, o.orgId, o.invitationId);
  await withdrawSetups(ctx, 'platform', row.id);
  return true;
}

/** Polaris ID changes are refused in dry run, and unless it is reachable, healthy and has the groups sign-in reads. */
export async function assertLive(
  ctx: ServiceContext,
  needs: { developer: boolean; org: boolean },
): Promise<void> {
  if (
    await idpReady(ctx, [
      ...(needs.developer ? ['developer' as const] : []),
      ...(needs.org ? ['console' as const] : []),
    ])
  )
    return;
  const dry =
    idpConfigured(ctx.env) &&
    (await idpClient(ctx.env, ctx.log)
      .health()
      .then((h) => h.mode === 'dry_run')
      .catch(() => false));
  throw dry
    ? new ConflictError('Polaris ID changes are in dry run.', 'IDP_DRY_RUN')
    : new UnavailableError(
        'Polaris ID is not reachable. Try again in a few minutes.',
        'IDP_UNAVAILABLE',
      );
}

export interface Issued {
  email: string;
  name: string | null;
  groups: readonly string[];
  developer: boolean;
  personal: boolean;
  platformAdmin: boolean;
  orgs: readonly PlatformInvitationOrgInput[];
  /** Each existing org's name, from the checks (null for a new org). */
  orgNames: readonly (string | null)[];
  /** The access request this answers; the issue batch fails when it is no longer pending. */
  accessRequestId: string | null;
}

/** The audit detail: what was granted, never the address. */
export function detailOf(op: string, input: Issued, prepared: readonly PreparedOrg[]) {
  return {
    op,
    groups: input.groups.length,
    developer: input.developer,
    ...(input.personal && { personal: true }),
    ...(input.platformAdmin && { platformAdmin: true }),
    ...(input.orgs.length > 0 && {
      orgs: input.orgs.map((o, i) => ({
        org: o.mode,
        ...(o.staff && { staff: true }),
        ...(o.mode === 'existing'
          ? { orgId: o.orgId, roles: o.roles }
          : { preset: prepared[i]?.newOrg?.preset }),
      })),
    }),
  };
}

/** A refusal about one org row names its field as `orgs.<index>.<field>`, as a schema issue would. */
export async function checkOrgAt(
  ctx: ServiceContext,
  actor: Actor,
  org: PlatformInvitationOrgInput,
  index: number,
  replacing: string | null = null,
): Promise<string | null> {
  try {
    return await checkProvisionOrg(ctx, actor, org, replacing);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    const field = /SLUG/.test(e.code)
      ? 'slug'
      : /STAFF/.test(e.code)
        ? 'staff'
        : /ROLE|ENTITL/.test(e.code) || e.feature
          ? 'roles'
          : org.mode === 'new'
            ? 'slug'
            : 'orgId';
    const issues = e.issues?.length
      ? e.issues.map((i) => ({ ...i, path: `orgs.${index}.${i.path}` }))
      : [{ path: `orgs.${index}.${field}`, message: e.message }];
    Object.defineProperty(e, 'issues', { value: issues });
    throw e;
  }
}
