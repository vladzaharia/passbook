import type { z } from 'zod';
import type {
  IncidentComponentSchema,
  IncidentImpactSchema,
  IncidentStatusSchema,
} from '../contracts/status.ts';

/** Words for platform notices, shared by the console, the scanner and the public page. */
export const NOTICE_STATUS: Record<z.infer<typeof IncidentStatusSchema>, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
};

export const NOTICE_IMPACT: Record<z.infer<typeof IncidentImpactSchema>, string> = {
  notice: 'Notice',
  degraded: 'Degraded',
  outage: 'Outage',
};

export const NOTICE_COMPONENT: Record<z.infer<typeof IncidentComponentSchema>, string> = {
  api: 'API',
  apple_push: 'Apple push',
  email: 'Email',
  webhooks: 'Webhooks',
  google: 'Google Wallet',
  samsung: 'Samsung Wallet',
  scanning: 'Scanning',
};

export const NOTICE_AUDIENCE = { platform: 'Platform', org: 'Your org' } as const;

export const NOTICE_COPY = {
  title: 'Notices',
  empty: 'No notices',
  view: 'View',
  dismiss: 'Dismiss',
  close: 'Close',
  edited: 'Edited',
  showUpdates: 'Show updates',
  hideUpdates: 'Hide updates',
  updates: 'Updates',
} as const;

export const noticeUpdated = (time: string) => `Updated ${time}`;
export const noticeResolved = (time: string) => `Resolved ${time}`;
export const noticeMore = (n: number) => `+${n}`;
/** The chip's accessible name: spoken, so the count reads as words. */
export const noticeChipLabel = (
  impact: z.infer<typeof IncidentImpactSchema>,
  title: string,
  more: number,
) => `${NOTICE_IMPACT[impact]}: ${title}${more > 0 ? `, and ${more} more` : ''}`;
