import type { LinkageSignal } from '../../../shared/contracts/billing-linkage.ts';
import { isUnverifiedEmail } from '../../../shared/email.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  adminPairs,
  contactPairs,
  dropStaleOpen,
  emailPairs,
  identityPairs,
  type Pair,
  upsertFinding,
} from './repo-linkage.ts';

/** A shared mailbox provider says nothing about one customer. */
const FREEMAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'fastmail.com',
]);

const domainOf = (email: string): string | null => {
  if (isUnverifiedEmail(email)) return null;
  const at = email.lastIndexOf('@');
  return at < 0 ? null : email.slice(at + 1);
};

/** Keys that more than one org shares, with the orgs that share each. */
export function sharedKeys(pairs: readonly Pair[]): Map<string, string[]> {
  const byKey = new Map<string, Set<string>>();
  for (const p of pairs) {
    if (!p.key) continue;
    const set = byKey.get(p.key) ?? new Set<string>();
    set.add(p.org_id);
    byKey.set(p.key, set);
  }
  const out = new Map<string, string[]>();
  for (const [key, set] of byKey) if (set.size > 1) out.set(key, [...set].sort());
  return out;
}

export async function detectLinkage(
  ctx: ServiceContext,
): Promise<{ signal: LinkageSignal; key: string; orgIds: string[] }[]> {
  const db = ctx.env.DB;
  const [admins, emails, identities, contacts] = await Promise.all([
    adminPairs(db),
    emailPairs(db),
    identityPairs(db),
    contactPairs(db),
  ]);
  const domains = emails.flatMap((p) => {
    const key = domainOf(p.key);
    return key && !FREEMAIL.has(key) ? [{ key, org_id: p.org_id }] : [];
  });
  const found: { signal: LinkageSignal; key: string; orgIds: string[] }[] = [];
  const add = (signal: LinkageSignal, pairs: readonly Pair[]) => {
    for (const [key, orgIds] of sharedKeys(pairs)) found.push({ signal, key, orgIds });
  };
  add('admin', admins);
  add('contact', contacts);
  add('identity', identities);
  add('domain', domains);
  return found;
}

/** Writes this run's findings; open ones that no longer hold go, decided ones stay as they are. */
export async function runLinkage(ctx: ServiceContext): Promise<number> {
  const now = ctx.clock.now();
  const found = await detectLinkage(ctx);
  for (const f of found) await upsertFinding(ctx.env.DB, { id: ctx.ids.id(), now, ...f });
  await dropStaleOpen(ctx.env.DB, now);
  return found.length;
}
