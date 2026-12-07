import { Search } from 'lucide-react';
import { LOOK_COPY } from '../../../../shared/copy/scan-operator-look.ts';
import { sessionTime } from '../../ui/session-time.ts';
import { PersonAvatar } from '../lists/person-avatar.tsx';
import type { useRoving } from '../lists/use-roving.ts';
import type { LookEntry } from './look-model.ts';

/** A Look up in the feed: a diamond on the avatar, and a verdict that is not one. */
export function LookRow({
  entry,
  index,
  selected,
  roving,
  onOpen,
  timeZone,
}: {
  entry: LookEntry;
  index: number;
  selected: boolean;
  roving: ReturnType<typeof useRoving>;
  onOpen: (passId: string) => void;
  timeZone?: string | undefined;
}) {
  const passId = entry.passId;
  return (
    <li
      className="op-row lk-row"
      data-row-key={entry.id}
      data-selected={selected || undefined}
      data-tone="look"
    >
      <button
        type="button"
        className="op-row-main"
        data-roving
        data-testid="op-look-row"
        tabIndex={roving.tabIndexOf(index)}
        aria-current={selected || undefined}
        aria-disabled={!passId || undefined}
        onFocus={() => roving.onFocusRow(index)}
        onClick={() => passId && onOpen(passId)}
      >
        <span className="lk-av">
          <PersonAvatar name={entry.title} tone="ok" />
          <i className="lk-diamond" aria-hidden>
            <Search />
          </i>
        </span>
        <span className="op-row-text">
          <span className="op-row-title" title={entry.title}>
            {entry.title}
          </span>
          <span className="op-row-meta">
            <em data-tone="look">{LOOK_COPY.feed.verdict}</em>
          </span>
        </span>
        <time className="op-row-time" dateTime={new Date(entry.at).toISOString()}>
          {sessionTime(entry.at, timeZone)}
        </time>
      </button>
    </li>
  );
}
