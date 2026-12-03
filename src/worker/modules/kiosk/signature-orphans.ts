import type { ServiceContext } from '../../platform/service-context.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { liveSignatureObjects } from './repo-signature-retention.ts';
import { deleteSignatures, parseSignatureKey, signaturePrefix } from './signature-store.ts';

const CURSORS = 'kiosk.signatureOrphanCursors';
const PAGE = 90;
const DAY = 86_400_000;

/**
 * Deletes objects under `orgs/{org}/agreements/` that no live acceptance names (any other name of a signature too) (a hard delete that failed after its
 * row went, a signature written and never recorded). One page of the listing per call, resumed from a stored
 * cursor; an object younger than a day is left, since a writer stores the object before its row. A failed list or
 * delete throws, so the cursor stays and the page is read again.
 */
export async function sweepOrphanSignatures(ctx: ServiceContext, orgId: string): Promise<number> {
  const stored = (await readSystemValue(ctx.env.DB, CURSORS)) as Record<string, string> | null;
  const cursors = stored && typeof stored === 'object' ? stored : {};
  const listed = await ctx.env.BUCKET.list({
    prefix: signaturePrefix(orgId),
    limit: PAGE,
    ...(cursors[orgId] ? { cursor: cursors[orgId] } : {}),
  });
  const old = listed.objects.filter((o) => ctx.clock.now() - o.uploaded.getTime() >= DAY);
  const named = old.map((o) => ({ key: o.key, parsed: parseSignatureKey(orgId, o.key) }));
  let removed = 0;
  // An object is owned only by the one its row names. The row is read again right before each delete, so a
  // writer that claimed the row since the listing is never undone; only a name no row holds goes.
  for (const n of named) {
    const live = n.parsed
      ? (await liveSignatureObjects(ctx.env.DB, orgId, [n.parsed.acceptanceId])).get(
          n.parsed.acceptanceId,
        )
      : undefined;
    if (n.parsed && live === n.parsed.object) continue;
    await deleteSignatures(ctx, [n.key]);
    removed++;
  }
  if (listed.truncated) cursors[orgId] = listed.cursor;
  else delete cursors[orgId];
  await writeSystemValue(ctx.env.DB, CURSORS, cursors, ctx.clock.now());
  return removed;
}
