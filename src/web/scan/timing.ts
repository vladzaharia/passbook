/** Reads of the same pass from any input inside this window are one scan (I1; I3 wires it). Silent. */
export const SAME_PASS_MS = 1500;

/** Every scan timing, in ms. One table (AC 3.4, SA 7.5); stream CC owns the reducer that reads it. */
export const SCAN_TIMING = {
  OK_HOLD: 1200,
  /** An ok verdict waits this long for its bundle peek; a new read still replaces it at once. */
  PEEK_HOLD: 2500,
  /** A different code is accepted from T0 + this (speed C2; SA 7.5 had 350). */
  NEXT_SCAN_AFTER_VERDICT: 150,
  /** A red or amber hold with no timer (desk) is replaced by a different code from here (what it was before C2). */
  NEXT_SCAN_AFTER_RED: 350,
  /** A pipelined verdict may replace an ok (or system) verdict once it has shown this long (speed C2). */
  OK_MIN_DISPLAY: 400,
  /** Check-in requests in flight at once, the open one plus pipelined ones (speed C2). */
  MAX_IN_FLIGHT: 2,
  REFUSED_HOLD: 3000,
  SAME_CODE_ACCEPTED_IGNORE: 5000,
  SAME_CODE_REFUSED_IGNORE: 30000,
  SAME_PASS: SAME_PASS_MS,
  CHIP: 1500,
  SPINNER_DELAY: 300,
  LOOKUP_TIMEOUT: 5000,
  HINT_AFTER: 4000,
  HINT_STEP: 4000,
  HINT_ACTIVE_WINDOW: 20000,
  IDLE_PAUSE: 60000,
  STREAM_RELEASE: 300000,
  FLOOD_SETTLE: 280,
  CARD_IDLE_CLEAR: 60000,
  UNDO_WINDOW: 600000,
  UNSURE_RETRY_EVERY: 10000,
  UNSURE_RETRY_WINDOW: 120000,
  READER_NO_READ_HINT: 8000,
  SEARCH_DEBOUNCE: 250,
  /** A result beat starts with the verdict (0) and lasts at most BEAT_MAX (BM M2). */
  BEAT_DELAY: 0,
  BEAT_MAX: 550,
  COUNTS_POLL: 15000,
  /** The result card: `rising` to `up`, `tucking` to removed, and the old card's tuck on an interrupt. */
  CARD_RISE: 120,
  CARD_TUCK: 180,
  CARD_SWAP_TUCK: 150,
  /** The camera dims in and out behind a desk panel. */
  DESK_DIM: 200,
  /** The dock's commit verb arms this long after the panel opens. */
  COMMIT_ARM: 260,
} as const;

export type ScanTimingKey = keyof typeof SCAN_TIMING;
