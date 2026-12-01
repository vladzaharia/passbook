import { Rss } from 'lucide-react';
import { PATHS } from '../../../shared/developers.ts';
import { shortDate } from '../model/dates.ts';
import { entryClass, noticeIndex } from '../model/notices.ts';
import type { ChangeEntry, Site, SiteNotice } from '../model/types.ts';
import { Versions } from './changelog-notice.tsx';

/** A day shows this many lines; the rest sit behind a disclosure. */
export const DAY_VISIBLE = 12;

type Group = [area: string, entries: ChangeEntry[]];

/** One day's lines by resource, `General` last. */
function byArea(entries: ChangeEntry[]): Group[] {
  const out = new Map<string, ChangeEntry[]>();
  for (const e of entries) out.set(e.area, [...(out.get(e.area) ?? []), e]);
  return [...out].sort(([a], [b]) =>
    a === 'General' ? 1 : b === 'General' ? -1 : a.localeCompare(b),
  );
}

/** Split the groups after `n` lines; a group that straddles the cut continues in the rest. */
export function fold(groups: Group[], n: number): [Group[], Group[]] {
  const head: Group[] = [];
  const rest: Group[] = [];
  let left = n;
  for (const [area, list] of groups) {
    if (left >= list.length) head.push([area, list]);
    else if (left > 0) {
      head.push([area, list.slice(0, left)]);
      rest.push([area, list.slice(left)]);
    } else rest.push([area, list]);
    left -= list.length;
  }
  return [head, rest];
}

function days(entries: ChangeEntry[]): [string, ChangeEntry[]][] {
  const out = new Map<string, ChangeEntry[]>();
  for (const e of entries) out.set(e.date, [...(out.get(e.date) ?? []), e]);
  return [...out];
}

function Line({ e, byId }: { e: ChangeEntry; byId: Map<string, SiteNotice> }) {
  const cls = entryClass(e, byId);
  const pill = cls === 'gated' ? 'warn' : 'neutral';
  const label = cls === 'gated' ? 'Breaking' : 'Pre-launch';
  return (
    <div
      className="lrow cl-item"
      data-kind={e.kind}
      data-gated={cls === 'gated' ? '1' : undefined}
      data-area={e.area}
    >
      <span className={`pill ${e.kind === 'Added' ? 'accent' : 'neutral'}`}>{e.kind}</span>
      {cls ? (
        e.notice && byId.has(e.notice) ? (
          <a className={`pill ${pill}`} href={`#${e.notice}`}>
            {label}
          </a>
        ) : (
          <span className={`pill ${pill}`}>{label}</span>
        )
      ) : null}
      <span className="sm cl-text">{e.text}</span>
    </div>
  );
}

function Groups({ groups, byId }: { groups: Group[]; byId: Map<string, SiteNotice> }) {
  return (
    <>
      {groups.map(([area, list]) => (
        <div key={area} className="cl-group" data-area={area}>
          <h3 className="cl-area-h xs">{area}</h3>
          {list.map((e) => (
            <Line key={e.text} e={e} byId={byId} />
          ))}
        </div>
      ))}
    </>
  );
}

/** Kind filters work without script (radio + :has); the area filter is a select that shell/filter.ts reveals. */
export function ChangelogView({ site }: { site: Site }) {
  const areas = [...new Set(site.changelog.map((e) => e.area))].sort();
  const kinds = [
    'All',
    'Added',
    'Changed',
    'Fixed',
    ...(has(site, 'Removed') ? ['Removed'] : []),
    'Breaking',
  ];
  const byId = noticeIndex(site);
  const current = site.versions[0];
  return (
    <>
      <div className="row g3 wrap-row between">
        <h1 className="h1 page-h">Changelog</h1>
        <a className="btn ghost sm" href={PATHS.changelogFeed}>
          <Rss aria-hidden="true" />
          Atom feed
        </a>
      </div>
      {current ? (
        <p className="lede muted mt2 prose">
          Current version <code>{current.date}</code>. Send it in the <code>PassBook-Version</code>{' '}
          header to pin it.
        </p>
      ) : null}
      <Versions site={site} />
      <div className="cl" data-changelog>
        <div className="cl-filters mt8" role="radiogroup" aria-label="Filter by kind">
          {kinds.map((k) => (
            <span key={k}>
              <input type="radio" name="kind" id={`k-${k}`} defaultChecked={k === 'All'} />
              <label htmlFor={`k-${k}`}>{k}</label>
            </span>
          ))}
          <select className="cl-area" data-area-filter aria-label="Filter by resource" hidden>
            <option value="">All resources</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        {site.changelog.length === 0 ? <p className="muted mt4">No entries yet.</p> : null}
        {days(site.changelog).map(([date, entries]) => {
          const [head, rest] = fold(byArea(entries), DAY_VISIBLE);
          const more = rest.reduce((n, [, l]) => n + l.length, 0);
          return (
            <section key={date} className="cl-day mt6" id={date}>
              <h2 className="h3">
                <time dateTime={date}>{shortDate(date)}</time>
              </h2>
              <div className="card cl-card mt2">
                <Groups groups={head} byId={byId} />
                {more ? (
                  <details className="cl-fold cl-more">
                    <summary className="sm">
                      <span>
                        Show <span data-more-n>{more}</span> more
                      </span>
                    </summary>
                    <Groups groups={rest} byId={byId} />
                  </details>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

const has = (site: Site, kind: string) => site.changelog.some((e) => e.kind === kind);
