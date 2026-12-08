import { ValidationError } from '../../platform/errors.ts';
import { personalOwners } from './repo-personal.ts';
import { orgNames } from './repo-targets.ts';

export interface GuardedText {
  field: string;
  text: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Case, width, composed form, apostrophes and invisible characters must not decide a match. */
const fold = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .toLowerCase()
    .replace(/\u0307/g, '')
    .replace(/\u00df/g, 'ss')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Names that are ordinary words in a note: tenants can rename an org to any of them, so they never guard. The
 * components, statuses and impacts a note is written in, plus common words of an outage.
 */
const COMMON_WORDS = new Set(
  [
    'api',
    'apple',
    'apple push',
    'push',
    'email',
    'webhook',
    'webhooks',
    'webhook delivery',
    'delivery',
    'google',
    'google wallet',
    'samsung',
    'samsung wallet',
    'wallet',
    'wallets',
    'scanning',
    'scanner',
    'scanners',
    'platform',
    'status',
    'incident',
    'outage',
    'degraded',
    'notice',
    'investigating',
    'identified',
    'monitoring',
    'resolved',
    'issue',
    'issues',
    'update',
    'updates',
    'pass',
    'passes',
    'passbook',
    'service',
    'services',
    'maintenance',
    'delay',
    'delays',
    'delayed',
    'fixed',
    'error',
    'errors',
    'test',
    'demo',
    'sandbox',
    'main',
    'home',
    'team',
  ].map(fold),
);

/**
 * A note is public or reaches many orgs, so it must not name one: a personal org carries a person's name. Refuses,
 * with a field error naming the match, any text holding the name of an org (four or more characters) as a whole
 * word, case-insensitive. `allowedOrgId` is the one org a single-org note targets: it may name itself.
 */
export async function assertNoOrgNames(
  db: D1Database,
  texts: readonly GuardedText[],
  allowedOrgId: string | null,
  byKey = false,
): Promise<void> {
  const present = texts.filter((t) => t.text.trim() !== '');
  if (present.length === 0) return;
  const issues = [];
  for (const org of await orgNames(db)) {
    if (org.id === allowedOrgId) continue;
    const name = org.name.trim();
    const key = fold(name);
    if (key.length < 4 || COMMON_WORDS.has(key)) continue;
    const pattern = key.split(' ').map(escapeRe).join('\\s+');
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'u');
    for (const t of present)
      if (word.test(fold(t.text)))
        issues.push({
          path: t.field,
          // A key never sees a personal org's name, not even to be told it matched.
          message:
            byKey && (await personalOwners(db, [org.id])).has(org.id)
              ? 'Names an organization. Remove it.'
              : `Names the organization "${name}". Remove it.`,
          code: 'INCIDENT_NAMES_ORG',
        });
  }
  if (issues.length > 0)
    throw new ValidationError('A note cannot name an organization.', issues, 'INCIDENT_NAMES_ORG');
}
