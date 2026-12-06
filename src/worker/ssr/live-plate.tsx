import { HOLDER_COPY } from '../../shared/copy/holder.ts';
import { LiveCodeMark } from '../../web/ui/live-code-mark.tsx';

/** Words the door script puts beside the mark, by state. */
export const LIVE_PLATE_WORDS = {
  live: HOLDER_COPY.liveCue,
  stale: HOLDER_COPY.liveStale,
  reconnecting: HOLDER_COPY.liveStaleCue,
  offline: HOLDER_COPY.liveOffline,
} as const;

const MARKS = [
  ['live', 'open'],
  ['reconnecting', 'reconnecting'],
  ['offline', 'offline'],
  ['expired', 'expired'],
] as const;

/**
 * The door view's plate: the mark and the word. One mark per state, the `[data-live]` attributes
 * pick which shows, and `/p/live.js` fills the word. The door is white in every theme, so the marks are light.
 */
export function LivePlate() {
  return (
    <p className="live-cue" data-live-cue="">
      {MARKS.map(([plate, state]) => (
        <span key={plate} data-plate={plate}>
          <LiveCodeMark size={20} state={state} scheme="light" decorative />
        </span>
      ))}
      <span data-live-label="" />
    </p>
  );
}
