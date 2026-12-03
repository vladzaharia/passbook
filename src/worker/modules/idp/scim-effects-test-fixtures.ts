import { env } from 'cloudflare:workers';
import { first } from '../../platform/db.ts';
import type { Person } from './access-test-fixtures.ts';
import { type ScimApp, scim } from './scim-test-fixtures.ts';
import { quietPerson, session } from './sync-test-fixtures.ts';

/** A linked person with two Polaris ID sessions and an email-link one, whose account is in Polaris ID with a role. */
export async function pushed(s: ScimApp, active = true) {
  const p = await quietPerson(s.r);
  s.r.fake.addAccount(p.subject, { roles: ['console'] });
  const live = [
    await session(s.r, p.id, ['user', 'console']),
    await session(s.r, p.id, ['user', 'developer']),
  ];
  const link = await session(s.r, p.id, ['user'], 'magic_link');
  const made = await scim(s, 'POST', '/Users', { externalId: p.subject, active });
  return { p, live, link, scimId: made.body.id as string };
}

/** The owner switches the account off in Polaris ID, then Polaris ID pushes it. */
export const ownerOff = (s: ScimApp, p: Person) => {
  const a = s.r.fake.accounts.get(p.subject);
  if (a) a.disabled = true;
};
export const off = (s: ScimApp, scimId: string, p: Person) =>
  scim(s, 'PUT', `/Users/${scimId}`, { externalId: p.subject, active: false });
export const mirror = (scimId: string) =>
  first<{ revoke_pending: number; revoked_at: number | null }>(
    env.DB,
    'SELECT revoke_pending, revoked_at FROM idp_directory_users WHERE scim_id = ?',
    [scimId],
  );
