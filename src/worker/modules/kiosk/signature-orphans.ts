import type { ServiceContext } from '../../platform/service-context.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { liveSignatureGens } from './repo-signature-retention.ts';
import { deleteSignatures, parseSignatureKey, signaturePrefix } from './signature-store.ts';

const CURSORS = 'kiosk.signatureOrphanCursors';
// One page is one IN list, and D1 binds at most 100 variables.
const PAGE = 90;
const DAY = 86_400_000;

/**
 * Deletes objects under `orgs/{org}/agreements/` that no live acceptance names (any other generation of a signature too) (a hard delete that failed after its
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
  const live = await liveSignatureGens(
    ctx.env.DB,
    orgId,
    named.flatMap((n) => (n.parsed ? [n.parsed.acceptanceId] : [])),
  );
  // An object is owned only by the generation its row names; older ones and unparsable keys are orphans.
  const orphans = named
    .filter((n) => !n.parsed || live.get(n.parsed.acceptanceId) !== n.parsed.gen)
    .map((n) => n.key);
  await deleteSignatures(ctx, orphans);
  if (listed.truncated) cursors[orgId] = listed.cursor;
  else delete cursors[orgId];
  await writeSystemValue(ctx.env.DB, CURSORS, cursors, ctx.clock.now());
  return orphans.length;
}
