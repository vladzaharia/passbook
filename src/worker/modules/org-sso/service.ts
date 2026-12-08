import type { z } from 'zod';
import {
  ORG_SSO_DOMAIN_WINDOW_MS,
  type OrgSsoCheckSchema,
  type OrgSsoConfigSchema,
  type PutOrgSsoSchema,
} from '../../../shared/contracts/org-sso.ts';
import type { Actor } from '../../platform/context.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { assertNotPreviewOnly } from '../developer/fence.ts';
import { checkDomain, txtName, txtValue } from './dns.ts';
import { mailOrgSsoChange } from './notice.ts';
import * as repo from './repo.ts';
import { markDomainChecked, markDomainOk } from './repo.ts';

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
  if (!existing && !input.clientSecret)
    throw new ValidationError(
      'Enter the client secret.',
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
  ctx.waitUntil(mailOrgSsoChange(ctx, orgId, 'config_changed'));
  const saved = await repo.getConfig(db, orgId);
  if (!saved) throw new NotFoundError('Org sign-on is not set up.', 'ORG_SSO_NOT_CONFIGURED');
  return view(ctx, saved);
}

/** Looks every domain's proof record up now. A good answer verifies or restores a domain; an absent or failed one only records itself, and the job applies the suspension rules. */
export async function checkOrgSso(
  ctx: ServiceContext,
  orgId: string,
): Promise<z.infer<typeof OrgSsoCheckSchema>> {
  const db = ctx.env.DB;
  const domains = await repo.listDomains(db, orgId);
  let current = 0;
  for (const d of domains) {
    const now = ctx.clock.now();
    const result = await checkDomain(d.domain, d.token);
    if (result === 'ok') {
      await markDomainOk(db, d.id, now);
      current++;
    } else {
      await markDomainChecked(db, d.id, now, result === 'error');
    }
  }
  await repo.syncState(ctx, orgId, ctx.clock.now(), ORG_SSO_DOMAIN_WINDOW_MS);
  return { checked: domains.length, current };
}
