import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { OrgNoticeListSchema, type OrgNoticeSchema } from '@/shared/contracts/status.ts';
import { BANNER_RESOLVED_HOURS } from '@/shared/notices.ts';
import { toast } from '../ui/toaster.tsx';
import { api } from './api.ts';
import { isApiError } from './errors.ts';
import { pollEvery } from './poll-backoff.ts';

export type OrgNotice = z.infer<typeof OrgNoticeSchema>;

const HOUR = 3_600_000;
const SEVERITY = { notice: 0, degraded: 1, outage: 2 } as const;

const base = (orgId: string) => `/api/v1/orgs/${encodeURIComponent(orgId)}/notices`;
/** Keyed by org: one org's notices never answer for another's. */
export const noticesKey = (orgId: string) => ['orgs', orgId, 'notices'] as const;

/** An open note, or one resolved in the last 24 hours. */
const isResolved = (n: OrgNotice) => n.resolvedAt !== null;
const recentlyResolved = (n: OrgNotice, now: number) =>
  n.resolvedAt !== null && now - n.resolvedAt < BANNER_RESOLVED_HOURS * HOUR;
/** An open outage cannot be closed, so it always counts. */
const shows = (n: OrgNotice, now: number) =>
  (!isResolved(n) && (!n.dismissed || n.impact === 'outage')) ||
  (recentlyResolved(n, now) && !n.dismissed);

export interface BannerPick {
  notice: OrgNotice;
  /** Other notices that also apply, shown as +N. */
  more: number;
}

/**
 * The one note the banner shows: the most severe open, undismissed note (outage, degraded, notice;
 * then the newest update); else a note resolved in the last 24 hours and not dismissed.
 */
export function pickBanner(notices: readonly OrgNotice[], now: number): BannerPick | null {
  const live = notices.filter((n) => shows(n, now));
  const open = live
    .filter((n) => !isResolved(n))
    .sort((a, b) => SEVERITY[b.impact] - SEVERITY[a.impact] || b.updatedAt - a.updatedAt);
  const done = live.filter(isResolved).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
  const notice = open[0] ?? done[0];
  return notice ? { notice, more: live.length - 1 } : null;
}

/** The sheet's order: open by severity then newest update, then resolved, newest first. */
export function sheetOrder(notices: readonly OrgNotice[]): OrgNotice[] {
  return [...notices].sort(
    (a, b) =>
      Number(isResolved(a)) - Number(isResolved(b)) ||
      (isResolved(a)
        ? (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)
        : SEVERITY[b.impact] - SEVERITY[a.impact] || b.updatedAt - a.updatedAt),
  );
}

/** Every note this org may read, refreshed each minute and when the tab regains focus. */
export function useOrgNotices(orgId: string | undefined) {
  return useQuery({
    queryKey: noticesKey(orgId ?? ''),
    queryFn: ({ signal }) => api.get(base(orgId ?? ''), OrgNoticeListSchema, { signal }),
    enabled: Boolean(orgId),
    staleTime: 15_000,
    refetchInterval: pollEvery(60_000),
    refetchOnWindowFocus: true,
    select: (data) => data.items,
  });
}

type Cache = z.infer<typeof OrgNoticeListSchema>;

/**
 * Close a note for this person until it has a new update. The cache changes first; a 409 means
 * a newer update (or an outage) won the race, so the list is read again and the banner shows it.
 */
export function useDismissNotice(orgId: string) {
  const client = useQueryClient();
  const key = noticesKey(orgId);
  return useMutation({
    mutationFn: (notice: OrgNotice) =>
      api.action('PUT', `${base(orgId)}/${encodeURIComponent(notice.id)}/dismissal`, {
        updateId: notice.updates[0]?.id,
      }),
    onMutate: async (notice) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<Cache>(key);
      client.setQueryData<Cache>(key, (old) =>
        old
          ? { items: old.items.map((n) => (n.id === notice.id ? { ...n, dismissed: true } : n)) }
          : old,
      );
      return { before };
    },
    onError: (error, _notice, context) => {
      if (isApiError(error) && error.isConflict) {
        void client.invalidateQueries({ queryKey: key });
        return;
      }
      if (context?.before) client.setQueryData(key, context.before);
      toast.error(error, 'Could not dismiss');
    },
  });
}

let alerted: string | null = null;
/**
 * Whether this outage may be announced as an alert: only the first one a session sees. Asking
 * again for the same note answers the same, so a re-render keeps its role.
 */
export function claimOutageAlert(id: string): boolean {
  alerted ??= id;
  return alerted === id;
}
export function resetOutageAlert(): void {
  alerted = null;
}
