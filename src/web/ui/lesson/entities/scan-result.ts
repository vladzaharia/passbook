import { ScanRecordListSchema } from '../../../../shared/contracts/scanners.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';
import { polled } from '../poll-adapter.ts';

/** Scans: the organization's latest 100, fetched fresh while a check reads them. The scanner is another page. */
export const adapter = polled(
  createAdapter({
    kind: 'scan-result',
    roots: [['lesson', 'entity', 'scan-result']],
    fetch: ({ orgId }, signal) =>
      api.get('/api/v1/scans', ScanRecordListSchema, { query: { orgId, limit: 100 }, signal }),
  }),
);
