const FIT_EVENTS = ['shrunk', 'dropped', 'ellipsized', 'overflow'] as const;

/** What fitting did to one block (03 3.5); `face` and `size` say where, `pt` the final size of a shrunk block. */
export interface FitEvent {
  /** The region slot. */
  slot: string;
  block: string;
  event: (typeof FIT_EVENTS)[number];
  face: string;
  size: string;
  pt?: number;
}
