import type { ChangeEntry, Site, SiteNotice } from './types.ts';

/** `gated`: a versioned or sunset change, shown as breaking. `pre`: a change before launch, shown neutral. */
export type NoticeClass = 'gated' | 'pre';

export const noticeClass = (n: SiteNotice): NoticeClass =>
  n.reach === 'opt-in' || n.reason === 'sunset' ? 'gated' : 'pre';

/** What an entry is: its notice's class, `gated` for a breaking entry with no notice, else null. */
export function entryClass(e: ChangeEntry, byId: Map<string, SiteNotice>): NoticeClass | null {
  const n = e.notice ? byId.get(e.notice) : undefined;
  if (n) return noticeClass(n);
  return e.breaking ? 'gated' : null;
}

export const noticeIndex = (site: Site) => new Map(site.breaking.map((n) => [n.id, n]));

/** The notices of the changelog's three places: one list per gated version, the post-sunset ones, and before launch. */
export function groupNotices(site: Site) {
  const gated = site.breaking.filter((n) => noticeClass(n) === 'gated');
  return {
    byVersion: (date: string) => gated.filter((n) => n.reach === 'opt-in' && n.version === date),
    sunset: gated.filter((n) => n.reach !== 'opt-in'),
    pre: site.breaking.filter((n) => noticeClass(n) === 'pre'),
  };
}
