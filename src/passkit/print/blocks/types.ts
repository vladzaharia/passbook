const FIT_EVENTS = ['shrunk', 'dropped', 'ellipsized', 'overflow', 'unmapped'] as const;

/** What fitting did to one block (03 3.5); `face` and `size` say where, `pt` the final size of a shrunk block. */
export interface FitEvent {
  /** The region slot. */
  slot: string;
  block: string;
  event: (typeof FIT_EVENTS)[number];
  face: string;
  size: string;
  pt?: number;
  /** `unmapped`: a stored region no slot of the drawn faces maps. */
  region?: string;
}
