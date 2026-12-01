import { ValidationError } from '../../platform/errors.ts';
import { orgNames } from './repo-targets.ts';

export interface GuardedText {
  field: string;
  text: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A note is public or reaches many orgs, so it must not name one: a personal org carries a person's name. Refuses,
 * with a field error naming the match, any text holding the name of an org (four or more characters) as a whole
 * word, case-insensitive. `allowedOrgId` is the one org a single-org note targets: it may name itself.
 */
export async function assertNoOrgNames(
  db: D1Database,
  texts: readonly GuardedText[],
  allowedOrgId: string | null,
): Promise<void> {
  const present = texts.filter((t) => t.text.trim() !== '');
  if (present.length === 0) return;
  const issues = [];
  for (const org of await orgNames(db)) {
    if (org.id === allowedOrgId) continue;
    const name = org.name.trim();
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, 'iu');
    for (const t of present)
      if (word.test(t.text))
        issues.push({
          path: t.field,
          message: `Names the organization "${name}". Remove it.`,
          code: 'INCIDENT_NAMES_ORG',
        });
  }
  if (issues.length > 0)
    throw new ValidationError('A note cannot name an organization.', issues, 'INCIDENT_NAMES_ORG');
}
