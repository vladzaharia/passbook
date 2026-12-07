import type { Personalization } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { stripGuestInput } from '../passes/guest-code-seal.ts';
import { deleteObjects } from '../passes/repo-ops-retention.ts';
import { type ExportRow, expiredExports, exportRows } from './repo.ts';
import { exportNotes } from './repo-export-notes.ts';
import { clearExports } from './repo-scrub-grants.ts';

/** A subject export stays this long after the request closes. */
export const EXPORT_TTL_MS = 7 * 86_400_000;
const SWEEP = 50;

export const subjectExportKey = (orgId: string, id: string) =>
  `exports/${orgId}/data-requests/${id}.json`;

/** The person's passes as one JSON file; the key is what the request keeps. */
export async function writeSubjectExport(
  ctx: ServiceContext,
  orgId: string,
  id: string,
  passIds: string[],
): Promise<string> {
  const key = subjectExportKey(orgId, id);
  const passes = (await exportRows(ctx.env.DB, orgId, passIds)).map((p) => ({
    ...p,
    personalization: stripGuestInput(
      JSON.parse(String(p.personalization ?? '{}')) as Personalization,
    ),
  }));
  const notes = await exportNotes(ctx.env.DB, orgId, passIds);
  await ctx.env.BUCKET.put(key, JSON.stringify({ requestId: id, passes, notes }), {
    httpMetadata: { contentType: 'application/json' },
  });
  return key;
}

/** Removes the files and forgets their keys, one org at a time. */
export async function dropExports(ctx: ServiceContext, rows: ExportRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  await deleteObjects(
    ctx.env.BUCKET,
    rows.map((r) => r.export_key),
  );
  const byOrg = Map.groupBy(rows, (r) => r.org_id);
  for (const [orgId, part] of byOrg)
    await clearExports(
      ctx,
      orgId,
      part[0]?.id ?? '',
      part.map((r) => r.id),
    );
  return rows.length;
}

/** The daily-ish sweep: exports past their week go. */
export async function expireExports(ctx: ServiceContext): Promise<void> {
  await dropExports(ctx, await expiredExports(ctx.env.DB, ctx.clock.now() - EXPORT_TTL_MS, SWEEP));
}
