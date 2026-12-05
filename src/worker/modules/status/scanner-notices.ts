import type { z } from 'zod';
import type { ScanNoticeSchema } from '../../../shared/contracts/status.ts';
import { scannerNoticesStmt } from './repo-notices.ts';

type ScanNotice = z.infer<typeof ScanNoticeSchema>;

export { scannerNoticesStmt };

/** The statement's rows as the session's `notices`. */
export function scannerNoticesOf(result: { results?: unknown[] } | undefined): ScanNotice[] {
  return ((result?.results ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    body: String(r.body ?? ''),
    status: r.status as ScanNotice['status'],
    impact: r.impact as ScanNotice['impact'],
    updatedAt: Number(r.updated_at),
  }));
}
