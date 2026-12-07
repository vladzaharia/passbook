import type { AccessRequest } from '../../../shared/contracts/access-request.ts';
import { run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { f, h } from '../api-keys/test-kit.ts';
import { admin } from '../idp/invitations/platform-test-fixtures.ts';
import { upsertRequest } from './repo-submit.ts';

export const DAY = 86_400_000;

export const request = (email: string, over: Partial<AccessRequest> = {}): AccessRequest => ({
  name: 'Maya Lin',
  email,
  org: 'Studio Lin',
  role: null,
  orgUrl: null,
  size: 'under-500',
  plan: 'unsure',
  timeZone: 'America/Los_Angeles',
  purpose: 'Memberships',
  message: 'Hello',
  ...over,
});

/** Stores one request through the site's own path; the address is unique to the call. */
export async function seed(
  ctx: ServiceContext,
  email: string,
  over: Partial<AccessRequest> = {},
  at = ctx.clock.now(),
): Promise<string> {
  const stored = await upsertRequest(ctx.env.DB, ctx.ids.id(), request(email, over), at);
  return stored.id;
}

export interface LinkOptions {
  expiresIn?: number;
  claimIn?: number;
  revoked?: boolean;
  accepted?: boolean;
}

/** An invitation row tied to a request, as the invitation service will write it. */
export async function linkInvitation(
  ctx: ServiceContext,
  requestId: string,
  email: string,
  options: LinkOptions = {},
): Promise<string> {
  const creator = await admin();
  const id = ctx.ids.id();
  const now = ctx.clock.now();
  const expires = now + (options.expiresIn ?? 7 * DAY);
  await run(
    ctx.env.DB,
    `INSERT INTO platform_invitations (id, email, token_hash, groups, developer, created_by_user, created_at, expires_at, claim_until, revoked_at, accepted_at, accepted_subject, access_request_id)
     VALUES (?, ?, ?, '[]', 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      email,
      await sha256Hex(id),
      creator.id,
      now,
      expires,
      now + (options.claimIn ?? expires - now + DAY),
      options.revoked ? now : null,
      options.accepted ? now : null,
      options.accepted ? 'subject' : null,
      requestId,
    ],
  );
  return id;
}

/** A platform admin signed in with Polaris ID, with the live grant. */
export async function platformAdmin() {
  const who = await admin();
  await run(
    h.env.DB,
    "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, ?)",
    [f().ids.id(), who.id, who.id, Date.now()],
  );
  return who;
}
