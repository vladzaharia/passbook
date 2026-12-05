import { adminRead, KNOWN } from './repo-incidents.ts';

export interface IncidentFilter {
  state?: 'open' | 'closed' | 'resolved' | 'withdrawn' | undefined;
  impact?: string | undefined;
  component?: string | undefined;
  audience?: 'all' | 'orgs' | undefined;
  q?: string | undefined;
}
export interface IncidentCursor {
  open: 0 | 1;
  startedAt: number;
  id: string;
}

const OPEN = '(resolved_at IS NULL AND withdrawn_at IS NULL)';
const STATE: Record<NonNullable<IncidentFilter['state']>, string> = {
  open: OPEN,
  closed: `NOT ${OPEN}`,
  resolved: '(resolved_at IS NOT NULL AND withdrawn_at IS NULL)',
  withdrawn: 'withdrawn_at IS NOT NULL',
};
const escapeLike = (q: string) => q.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/** Every incident the admin may see, filtered, one keyset page of `limit` (callers ask for one extra to learn if more follow). */
export function listIncidentRows(
  db: D1Database,
  filter: IncidentFilter,
  after: IncidentCursor | null,
  limit: number,
) {
  const where: string[] = [KNOWN];
  const params: (string | number)[] = [];
  if (filter.state) where.push(STATE[filter.state]);
  if (filter.impact) {
    where.push('impact = ?');
    params.push(filter.impact);
  }
  if (filter.component === 'all') where.push('component IS NULL');
  else if (filter.component) {
    where.push('component = ?');
    params.push(filter.component);
  }
  if (filter.audience) {
    where.push('audience = ?');
    params.push(filter.audience);
  }
  if (filter.q) {
    where.push("title LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filter.q)}%`);
  }
  if (after) {
    where.push(
      `(${OPEN} < ? OR (${OPEN} = ? AND (started_at < ? OR (started_at = ? AND id < ?))))`,
    );
    params.push(after.open, after.open, after.startedAt, after.startedAt, after.id);
  }
  return adminRead(db, where.join(' AND '), params, limit);
}
