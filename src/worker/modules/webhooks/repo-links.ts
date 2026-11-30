import { WEBHOOK_MAX_LINKS } from '../../../shared/contracts/webhooks.ts';
import { all, placeholders } from '../../platform/db.ts';
import type { PassLink } from './payload.ts';

interface Raw {
  local_id: string;
  connection_id: string;
  object_type: string;
  external_id: string;
  role: 'primary' | 'secondary';
}

/** D1 binds at most 100 values a statement. */
const CHUNK = 50;

/** The active links of the given passes, `links[]` of a pass event. Primary first, then stable order; at most 20 each. */
export async function activeLinksOf(
  db: D1Database,
  orgId: string,
  passIds: readonly string[],
): Promise<Map<string, PassLink[]>> {
  const out = new Map<string, PassLink[]>();
  const ids = [...new Set(passIds)];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const rows = await all<Raw>(
      db,
      `SELECT local_id, connection_id, object_type, external_id, role FROM connection_links
       WHERE org_id = ? AND state = 'active' AND local_id IN (${placeholders(part.length)})
       ORDER BY local_id, role = 'primary' DESC, connection_id, object_type, external_id`,
      [orgId, ...part],
    );
    for (const r of rows) {
      const list = out.get(r.local_id) ?? [];
      if (list.length >= WEBHOOK_MAX_LINKS) continue;
      list.push({
        connectionId: r.connection_id,
        objectType: r.object_type,
        externalId: r.external_id,
        role: r.role,
      });
      out.set(r.local_id, list);
    }
  }
  return out;
}
