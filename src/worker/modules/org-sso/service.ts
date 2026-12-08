import type { z } from 'zod';
import {
  ORG_SSO_DOMAIN_WINDOW_MS,
  type OrgSsoCheckSchema,
  type OrgSsoConfigSchema,
  type PutOrgSsoSchema,
} from '../../../shared/contracts/org-sso.ts';
import type { Actor } from '../../platform/context.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { revokeOrgSsoAccess } from '../auth/sessions.ts';
import { auditActor } from '../audit/service.ts';
import { assertNotPreviewOnly } from '../developer/fence.ts';
import { txtName, txtValue } from './dns.ts';
import { decideDomain, syncOrg } from './domain-check.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo.ts';

type Config = z.infer<typeof OrgSsoConfigSchema>;

function domainState(d: repo.DomainRow, now: number): Config['domains'][number]['state'] {
  if (d.suspended_at !== null) return 'suspended';
  if (d.verified_at === null) return 'pending';
  return d.last_ok_at !== null && d.last_ok_at >= now - ORG_SSO_DOMAIN_WINDOW_MS
    ? 'current'
    : 'stale';
}

async function view(ctx: ServiceContext, config: repo.ConfigRow): Promise<Config> {
  const now = ctx.clock.now();
  const domains = await repo.listDomains(ctx.env.DB, config.org_id);
  return {
    orgId: config.org_id,
    state: config.state,
    issuer: config.issuer,
    clientId: config.client_id,
    secretSet: true,
    version: config.version,
    testedAt: config.tested_at,
    domains: domains.map((d) => ({
      domain: d.domain,
      recordName: txtName(d.domain),
      recordValue: txtValue(d.token),
      verifiedAt: d.verified_at,
      lastCheckedAt: d.last_checked_at,
      state: domainState(d, now),
    })),
    updatedAt: config.updated_at,
  };
}

export async function getOrgSso(ctx: ServiceContext, orgId: string): Promise<Config> {
  const config = await repo.getConfig(ctx.env.DB, orgId);
  if (!config) throw new NotFoundError('Org sign-on is not set up.', 'ORG_SSO_NOT_CONFIGURED');
  return view(ctx, config);
}

/**
 * Sets the org's sign-on config. Any change to the issuer, client, secret or domains puts it back to draft, ends its
 * sign-on sessions and tells the org admins. The same values again change nothing.
 */
export async function putOrgSso(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  input: z.infer<typeof PutOrgSsoSchema>,
): Promise<Config> {
  const db = ctx.env.DB;
  await assertNotPreviewOnly(db, orgId);
  const existing = await repo.getConfig(db, orgId);
  const rebound =
    existing !== null &&
    (existing.issuer !== input.issuer || existing.client_id !== input.clientId);
  // The stored secret belongs to the issuer and client it was entered for: it never carries over to another.
  if ((!existing || rebound) && !input.clientSecret)
    throw new ValidationError(
      rebound
        ? 'Enter the client secret again when the issuer or client changes.'
        : 'Enter the client secret.',
      [{ path: 'clientSecret', message: 'Enter the client secret.' }],
      'ORG_SSO_SECRET_REQUIRED',
    );
  const domains = [...new Set(input.domains)];
  const held = existing ? await repo.listDomains(db, orgId) : [];
  const keep = domains.filter((d) => held.some((h) => h.domain === d));
  const unchanged =
    existing &&
    !input.clientSecret &&
    existing.issuer === input.issuer &&
    existing.client_id === input.clientId &&
    keep.length === domains.length &&
    held.length === domains.length;
  if (unchanged) return view(ctx, existing);

  const id = existing?.id ?? ctx.ids.id();
  const now = ctx.clock.now();
  const envelope = input.clientSecret
    ? await encryptSecret(
        await loadKekRing(ctx.env),
        input.clientSecret,
        credentialAad(id, orgId, 'org_sso_client'),
      )
    : null;
  await repo.writeConfig(
    ctx,
    {
      id,
      orgId,
      issuer: input.issuer,
      clientId: input.clientId,
      envelope,
      keep,
      add: domains
        .filter((d) => !keep.includes(d))
        .map((domain) => ({ id: ctx.ids.id(), domain, token: ctx.ids.token(24) })),
      by: actor.id ?? 'system',
      now,
    },
    existing !== null,
    {
      ...auditActor(actor),
      orgId,
      action: 'org_sso.config_changed',
      targetType: 'org_sso_config',
      targetId: id,
      detail: {
        issuer: input.issuer,
        clientId: input.clientId,
        domains,
        secretChanged: envelope !== null,
      },
    },
  );
  await revokeOrgSsoAccess(ctx, orgId);
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'config_changed'));
  const saved = await repo.getConfig(db, orgId);
  if (!saved) throw new NotFoundError('Org sign-on is not set up.', 'ORG_SSO_NOT_CONFIGURED');
  return view(ctx, saved);
}

/** Looks every domain's proof record up now, by the same decision as the job: a good answer verifies or restores a domain, an absent one suspends it, an error counts toward the 50 h window. */
export async function checkOrgSso(
  ctx: ServiceContext,
  orgId: string,
): Promise<z.infer<typeof OrgSsoCheckSchema>> {
  const domains = await repo.listDomains(ctx.env.DB, orgId);
  let current = 0;
  let taken: unknown;
  for (const d of domains) {
    try {
      if ((await decideDomain(ctx, d)) === 'ok') current++;
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      taken ??= e;
    }
  }
  await syncOrg(ctx, orgId);
  if (taken) throw taken;
  return { checked: domains.length, current };
}
