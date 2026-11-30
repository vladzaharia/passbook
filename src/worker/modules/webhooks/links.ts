import {
  WEBHOOK_LINKS_VERSIONS,
  type WebhookApiVersion,
} from '../../../shared/contracts/webhooks.ts';
import type { FeedRow, PassLink } from './payload.ts';
import { activeLinksOf } from './repo-links.ts';

/** The links of the passes behind `rows`, by pass id. Empty, with no query, for a version without `links[]`. */
export async function linksFor(
  db: D1Database,
  orgId: string,
  rows: readonly FeedRow[],
  apiVersion: WebhookApiVersion,
): Promise<Map<string, PassLink[]>> {
  if (!WEBHOOK_LINKS_VERSIONS.includes(apiVersion)) return new Map();
  const ids = rows.flatMap((r) => (r.passId === null ? [] : [r.passId]));
  return ids.length === 0 ? new Map() : activeLinksOf(db, orgId, ids);
}
