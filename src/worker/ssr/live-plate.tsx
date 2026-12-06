import { LIVE_PLATE_MARK, LIVE_PLATE_WORD, type LivePlateState } from '../../shared/live-plate.ts';
import { LiveCodeMark } from '../../web/ui/live-code-mark.tsx';

/** Words the door script puts beside the mark, by state. */
export const LIVE_PLATE_WORDS = {
  live: LIVE_PLATE_WORD.live,
  stale: LIVE_PLATE_WORD.expired,
  reconnecting: LIVE_PLATE_WORD.reconnecting,
  offline: LIVE_PLATE_WORD.offline,
} as const;

const PLATES = Object.keys(LIVE_PLATE_MARK) as LivePlateState[];

/**
 * The door view's plate: the mark and the word. One mark per state, the `[data-live]` attributes
 * pick which shows, and `/p/live.js` fills the word. The door is white in every theme, so the marks are light.
 */
export function LivePlate() {
  return (
    <p className="live-cue" data-live-cue="">
      {PLATES.map((plate) => (
        <span key={plate} data-plate={plate}>
          <LiveCodeMark size={20} state={LIVE_PLATE_MARK[plate]} scheme="light" decorative />
        </span>
      ))}
      <span data-live-label="" aria-hidden="true" />
      <span data-live-status="" className="sr-only" role="status" />
    </p>
  );
}
