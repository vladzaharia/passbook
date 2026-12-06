import { HOLDER_COPY } from './copy/holder.ts';
import { HOLDER_LIVE_COPY } from './copy/holder-live.ts';
import { LIVE_CODE_COPY } from './copy/live-code.ts';
import type { LiveCodeState } from './live-code-mark-paint.ts';

export type LivePlateState = 'live' | 'reconnecting' | 'offline' | 'expired';

/** The mark each plate state draws. One source for the portal and the door. */
export const LIVE_PLATE_MARK: Record<LivePlateState, LiveCodeState> = {
  live: 'open',
  reconnecting: 'reconnecting',
  offline: 'offline',
  expired: 'expired',
};

/** The word each plate state says, on screen and to a screen reader. */
export const LIVE_PLATE_WORD: Record<LivePlateState, string> = {
  live: LIVE_CODE_COPY.name,
  reconnecting: HOLDER_LIVE_COPY.reconnecting,
  offline: HOLDER_LIVE_COPY.offline,
  expired: HOLDER_COPY.liveStale,
};
