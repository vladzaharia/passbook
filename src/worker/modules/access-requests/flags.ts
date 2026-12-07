import type { z } from 'zod';
import type { AccessRequestFlagsSchema } from '../../../shared/contracts/access-requests.ts';
import { usableDomain } from '../../../shared/freemail.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgsByMemberDomain, orgsByWebsiteText, userIdByEmail } from './repo-flags.ts';

type Flags = z.infer<typeof AccessRequestFlagsSchema>;
const CAP = 5;

const hostOf = (url: string | null): string | null => {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};

/** Hints for the admin deciding: a known user, and orgs the address or website domain points at. Detail only. */
export async function flagsOf(
  ctx: ServiceContext,
  row: { email: string; org_url: string | null },
): Promise<Flags> {
  const db = ctx.env.DB;
  const emailDomain = row.email.slice(row.email.lastIndexOf('@') + 1).toLowerCase();
  const siteDomain = hostOf(row.org_url);
  const domains = [...new Set([emailDomain, siteDomain])].filter(
    (d): d is string => d !== null && usableDomain(d),
  );
  const userId = await userIdByEmail(db, row.email);
  const found = new Map<string, Flags['orgs'][number]>();
  for (const domain of domains) {
    for (const o of await orgsByMemberDomain(db, domain, CAP)) {
      if (!found.has(o.id)) found.set(o.id, { ...o, via: 'members' });
    }
  }
  for (const domain of domains) {
    for (const o of await orgsByWebsiteText(db, domain, CAP * 4)) {
      const host = hostOf(o.website);
      const hit = host !== null && (host === domain || host.endsWith(`.${domain}`));
      if (hit && !found.has(o.id))
        found.set(o.id, { id: o.id, name: o.name, slug: o.slug, via: 'website' });
    }
  }
  return { userId, orgs: [...found.values()].slice(0, CAP) };
}
