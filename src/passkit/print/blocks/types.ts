const FIT_EVENTS = [
  'shrunk',
  'cut',
  'moved',
  'dropped',
  'ellipsized',
  'overflow',
  'unmapped',
  'demoted',
  'omitted',
] as const;

/** What fitting did to one block (03 3.5); `face` and `size` say where, `pt` the final size of a shrunk block. */
export interface FitEvent {
  /** The region slot. */
  slot: string;
  block: string;
  event: (typeof FIT_EVENTS)[number];
  face: string;
  size: string;
  pt?: number;
  /** `cut`: entries or lines still shown. */
  rows?: number;
  /** `moved`: the region slot the block went to. */
  to?: string;
  /** `unmapped`: a stored region no slot of the drawn faces maps. `omitted`: the region the frame leaves out at this size. */
  region?: string;
}
