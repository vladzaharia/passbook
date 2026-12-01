import type { OrgNotice } from './notices.ts';

export const NOW = 1_800_000_000_000;
export const HOUR = 3_600_000;

export function notice(id: string, over: Partial<OrgNotice> = {}): OrgNotice {
  return {
    id,
    title: `Note ${id}`,
    note: 'Looking into it.',
    component: null,
    impact: 'degraded',
    status: 'investigating',
    startedAt: NOW - 2 * HOUR,
    updatedAt: NOW - HOUR,
    resolvedAt: null,
    titleEditedAt: null,
    updates: [
      {
        id: `${id}-u1`,
        status: 'investigating',
        impact: 'degraded',
        body: 'Looking into it.',
        postedAt: NOW - HOUR,
        editedAt: null,
      },
    ],
    audience: 'platform',
    dismissed: false,
    dismissible: true,
    ...over,
  };
}
