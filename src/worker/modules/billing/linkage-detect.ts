import type { LinkageSignal } from '../../../shared/contracts/billing-linkage.ts';
import { isUnverifiedEmail } from '../../../shared/email.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  dropStaleOpen,
  keysOfOrgs,
  orgSlice,
  type Pair,
  pairsOfKeys,
  SOURCES,
  upsertFindings,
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

/** A domain worth comparing: not a shared mailbox provider and not the unverified placeholder. */
const usableDomain = (domain: string): boolean =>
  !FREEMAIL.has(domain) && !isUnverifiedEmail(`x@${domain}`);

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

type Found = { signal: LinkageSignal; key: string; orgIds: string[] };

/** Findings for the keys the slice's orgs hold: each key is checked against every live org, so a pair split across slices is still found. */
export async function detectSlice(
  ctx: ServiceContext,
  orgIds: readonly string[],
): Promise<Found[]> {
  const db = ctx.env.DB;
  const found: Found[] = [];
  for (const signal of ['admin', 'contact', 'identity', 'domain'] as const) {
    const source = SOURCES[signal];
    let keys = await keysOfOrgs(db, source, orgIds);
    if (signal === 'domain') keys = keys.filter(usableDomain);
    if (keys.length === 0) continue;
    for (const [key, ids] of sharedKeys(await pairsOfKeys(db, source, keys)))
      found.push({ signal, key, orgIds: ids });
  }
  return found;
}

/** Orgs per slice of a detector pass. */
export const LINKAGE_SLICE = 40;

export interface LinkageSlice {
  /** The last org of this slice, or null when the pass is done. */
  next: string | null;
  found: number;
}

/**
 * One slice of a pass that began at `since`: refreshes the findings of its orgs' keys. After the last slice the open
 * findings no slice saw go; decided ones stay as they are.
 */
export async function runLinkageSlice(
  ctx: ServiceContext,
  since: number,
  after = '',
  limit = LINKAGE_SLICE,
): Promise<LinkageSlice> {
  const orgIds = await orgSlice(ctx.env.DB, after, limit);
  const found = await detectSlice(ctx, orgIds);
  await upsertFindings(
    ctx,
    found.map((f) => ({ id: ctx.ids.id(), ...f })),
    since,
  );
  const last = orgIds.length === limit ? (orgIds[orgIds.length - 1] ?? null) : null;
  if (last === null) await dropStaleOpen(ctx, since);
  return { next: last, found: found.length };
}
