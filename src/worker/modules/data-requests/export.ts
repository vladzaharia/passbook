import type { ServiceContext } from '../../platform/service-context.ts';
import { exportRows } from './repo.ts';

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
    personalization: JSON.parse(String(p.personalization ?? '{}')) as unknown,
  }));
  await ctx.env.BUCKET.put(key, JSON.stringify({ requestId: id, passes }), {
    httpMetadata: { contentType: 'application/json' },
  });
  return key;
}
