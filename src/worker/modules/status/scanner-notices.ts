import type { z } from 'zod';
import { ScanNoticeSchema } from '../../../shared/contracts/status.ts';
import type { Logger } from '../../platform/log.ts';
import { scannerNoticesStmt } from './repo-notices.ts';

type ScanNotice = z.infer<typeof ScanNoticeSchema>;

export { scannerNoticesStmt };

/** The statement's rows as the session's `notices`. A row that does not read is dropped and logged, never thrown. */
export function scannerNoticesOf(
  log: Pick<Logger, 'error'>,
  orgId: string,
  result: { results?: unknown[] } | undefined,
): ScanNotice[] {
  const notices: ScanNotice[] = [];
  for (const r of (result?.results ?? []) as Record<string, unknown>[]) {
    const parsed = ScanNoticeSchema.safeParse({
      id: r.id,
      title: r.title,
      body: r.body ?? '',
      status: r.status,
      impact: r.impact,
      updatedAt: r.updated_at,
    });
    if (parsed.success) notices.push(parsed.data);
    else log.error('scan.session_notice_unreadable', { orgId, code: 'SCAN_NOTICE_UNREADABLE' });
  }
  return notices;
}
