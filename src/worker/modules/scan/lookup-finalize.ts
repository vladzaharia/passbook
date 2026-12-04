import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { ScanActor } from './guard.ts';
import { type LookupEntry, lookupHistoryStmts } from './lookup-history.ts';
import { photoGrantUrl, scannerPassActive } from './member-photo.ts';
import {
  type LookupPassRow,
  lookupPassesAllVisible,
  lookupPassesStmt,
} from './repo-lookup-final.ts';
import { scanAuthorizedStmt, scanReadAuthority } from './repo-read-authority.ts';
import { capturedReleaseId, passChanged } from './repo-resolve-outcome-current.ts';

/** What kind of thing was searched and how long it was: never the text itself. */
export function lookupAuditDetail(q: string, email: string | null, hits: number) {
  const kind = email
    ? 'email'
    : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)
      ? 'id'
      : /^\S{8,}$/.test(q) && /\d/.test(q)
        ? 'code'
        : 'name';
  return { count: hits, kind, prefixLen: Array.from(q).length, hits };
}

/**
 * The entries still visible to the actor, in one batch: its authority, the passes' current standing
 * (`lookupPassesStmt`) and each last scan's pass lineage. Null when the actor no longer holds or
 * nothing of a non-empty page is visible. A release that changed how a lost pass is used is a real
 * race, not an absent pass: 409. `audit` rides the same batch and is written only while the actor's
 * authority holds and every entry is still visible, so the lookup is audited in the transaction that
 * proves it may answer in full; `written` says whether it was.
 */
export async function finalizeLookup(
  ctx: ServiceContext,
  actor: ScanActor,
  entries: readonly LookupEntry[],
  refs: readonly string[],
  audit?: { orgId: string; count: number; detail: object; written?: boolean },
): Promise<LookupEntry[] | null> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const auth = scanReadAuthority(actor, { now });
  const passes = entries.length ? lookupPassesStmt(db, auth, actor, entries, refs) : null;
  if (entries.length && !passes) return null;
  const histories = entries.map((entry) =>
    entry.history ? lookupHistoryStmts(db, entry.history, now) : [],
  );
  const fence = audit ? lookupPassesAllVisible(auth, actor, entries, refs) : null;
  const results = await db.batch<Record<string, unknown>>([
    scanAuthorizedStmt(db, auth),
    ...(passes ? [passes] : []),
    ...histories.flat(),
    ...(audit && fence
      ? [
          auditStmtWhere(
            db,
            ctx,
            {
              orgId: audit.orgId,
              actorType: actor.actor.type,
              actorId: actor.actor.id,
              action: 'scan.lookup',
              detail: audit.detail,
            },
            fence.sql,
            fence.params,
          ),
        ]
      : []),
  ]);
  if (results[0]?.results?.[0]?.authorized !== 1) return null;
  if (audit && fence) audit.written = results.at(-1)?.meta?.changes === 1;
  const rows = new Map(
    ((results[1]?.results ?? []) as unknown as LookupPassRow[]).map((row) => [row.i, row]),
  );
  const visible: LookupEntry[] = [];
  let at = 2;
  for (const [index, entry] of entries.entries()) {
    const history = histories[index] ?? [];
    const historyCurrent =
      history.length > 0 &&
      history.every((_, offset) => results[at + offset]?.results?.[0]?.authorized === 1);
    at += history.length;
    const row = rows.get(index);
    // A Wallet that expired since the read is no longer a pass to list.
    if (!scannerPassActive(entry.source, entry.found.passJson, now)) continue;
    if (!row || row.pass_ok < 1) {
      // A release that changed how the pass is used is a real race, not an absent pass.
      if (row?.present === 1 && row.head !== capturedReleaseId(entry.source)) throw passChanged();
      continue;
    }
    entry.item.lastScanAt = historyCurrent ? entry.item.lastScanAt : null;
    entry.item.photoUrl =
      row.pass_ok === 2 && entry.photoGrant && entry.photoGrant.grant.expiresAt > now
        ? photoGrantUrl(actor, entry.source.pass.id, entry.photoGrant.grant)
        : null;
    visible.push(entry);
  }
  return visible.length === 0 && entries.length > 0 ? null : visible;
}
