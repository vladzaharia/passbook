import { ORG_SSO_DOMAIN_WINDOW_MS } from '../../../shared/contracts/org-sso.ts';
import { normalizeEmail } from '../../../shared/email.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createUser } from '../auth/account-claims.ts';
import { findUserByEmail, getUser } from '../auth/repo.ts';
import { recordAudit } from '../audit/service.ts';
import { liveGrantOf } from '../idp/repo-role-grants.ts';
import { mailOrgSsoLinked } from './notice-linked.ts';
import { getConfig } from './repo.ts';
import {
  type FlowRow,
  domainCurrent,
  identityUser,
  linkIdentity,
  reachableBy,
  subjectOf,
} from './repo-flows.ts';

export interface VerifiedClaims {
  subject: string;
  email: string;
  name: string | null;
  domain: string;
}

const OPEN_STATES: Record<FlowRow['purpose'], readonly string[]> = {
  sign_in: ['enabled', 'enforced'],
  step_up: ['enabled', 'enforced'],
  test: ['draft', 'tested', 'enabled', 'enforced'],
};

const refuse = (message: string, code: string) => new ForbiddenError(message, code);

/**
 * Steps 0 to 2 of linking: the config is still the one the flow started under, the ID token names a verified address,
 * and that address's domain is current. Nothing is written.
 */
export async function verifyClaims(
  ctx: ServiceContext,
  flow: FlowRow,
  claims: Record<string, unknown>,
): Promise<VerifiedClaims> {
  const now = ctx.clock.now();
  const config = await getConfig(ctx.env.DB, flow.org_id);
  if (
    !config ||
    !OPEN_STATES[flow.purpose].includes(config.state) ||
    config.version !== flow.config_version ||
    config.issuer !== flow.issuer ||
    config.client_id !== flow.client_id
  )
    throw refuse('Org sign-on is not available right now.', 'ORG_SSO_UNAVAILABLE');
  const subject = typeof claims.sub === 'string' ? claims.sub : '';
  const raw = typeof claims.email === 'string' ? claims.email : '';
  const email = normalizeEmail(raw);
  const at = email.lastIndexOf('@');
  if (!subject || claims.email_verified !== true || at < 1)
    throw refuse(
      'The identity provider did not verify an email address.',
      'ORG_SSO_EMAIL_UNVERIFIED',
    );
  const domain = email.slice(at + 1);
  if (!(await domainCurrent(ctx.env.DB, flow.org_id, domain, now - ORG_SSO_DOMAIN_WINDOW_MS)))
    throw refuse(
      'This email domain is not verified for org sign-on.',
      'ORG_SSO_DOMAIN_NOT_CURRENT',
    );
  return {
    subject,
    email,
    name: typeof claims.name === 'string' ? claims.name : null,
    domain,
  };
}

async function refusal(ctx: ServiceContext, orgId: string, userId: string, code: string) {
  await recordAudit(ctx, {
    orgId,
    actorType: 'user',
    actorId: userId,
    action: 'org_sso.refused',
    targetType: 'user',
    targetId: userId,
    detail: { code },
  });
}

async function assertNotAdmin(ctx: ServiceContext, orgId: string, userId: string) {
  if (!(await liveGrantOf(ctx.env.DB, userId, 'platform_admin'))) return;
  await refusal(ctx, orgId, userId, 'ORG_SSO_ADMIN_REFUSED');
  throw refuse('Platform admins sign in with Polaris ID.', 'ORG_SSO_ADMIN_REFUSED');
}

/**
 * Steps 3 to 6: the person this subject signs in as. A known subject keeps its person; a new one links only to a
 * person the org already reaches (member, open invitation, live sponsorship), by the verified address, and only to
 * the one subject the org's issuer gives them. Platform admins are never linked. Returns whether this was the first link.
 */
export async function linkPerson(
  ctx: ServiceContext,
  flow: FlowRow,
  v: VerifiedClaims,
): Promise<{ userId: string; first: boolean }> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const known = await identityUser(db, flow.org_id, flow.issuer, v.subject);
  const user = known ? await getUser(db, known.user_id) : await findUserByEmail(db, v.email);
  if (user && user.status !== 'active')
    throw refuse('This address is not a member of the organization.', 'ORG_SSO_NOT_MEMBER');
  if (!(await reachableBy(db, flow.org_id, user?.id ?? null, v.email, now)))
    throw refuse('This address is not a member of the organization.', 'ORG_SSO_NOT_MEMBER');
  if (user) await assertNotAdmin(ctx, flow.org_id, user.id);
  if (known && user) return { userId: user.id, first: false };

  // No shadow users: an account is made only for an address an open invitation names.
  const person = user ?? (await createUser(ctx, v.email, v.name));
  const held = await subjectOf(db, flow.org_id, flow.issuer, person.id);
  if (held && held.subject !== v.subject) {
    await refusal(ctx, flow.org_id, person.id, 'ORG_SSO_IDENTITY_CONFLICT');
    throw new ConflictError(
      'This address is linked to another sign-in.',
      'ORG_SSO_IDENTITY_CONFLICT',
    );
  }
  const linked = await linkIdentity(
    ctx,
    { orgId: flow.org_id, issuer: flow.issuer, subject: v.subject, userId: person.id, now },
    {
      orgId: flow.org_id,
      actorType: 'user',
      actorId: person.id,
      action: 'org_sso.linked',
      targetType: 'user',
      targetId: person.id,
      detail: { domain: v.domain },
    },
  );
  if (!linked) {
    const winner = await identityUser(db, flow.org_id, flow.issuer, v.subject);
    if (winner?.user_id !== person.id)
      throw new ConflictError(
        'This address is linked to another sign-in.',
        'ORG_SSO_IDENTITY_CONFLICT',
      );
    return { userId: person.id, first: false };
  }
  ctx.waitUntil(mailOrgSsoLinked(ctx, flow.org_id, person.id));
  return { userId: person.id, first: true };
}
