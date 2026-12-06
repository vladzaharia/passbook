export const LIVE_CODE_COPY = {
  name: 'LiveCode',
  detail: "Changes on its own. Screenshots won't scan.",
  /** Barcode alt text is the human number only, never the word LiveCode. */
  altText: (humanNumber: string): string => humanNumber,
  docs: 'LiveCode (`rolling`)',
  equation: 'LiveCode + PIN = High',
  /** The scanner's result card. */
  verified: 'LiveCode verified',
  notVerified: 'LiveCode not verified',
} as const;

/** Why the compositor refuses a lockup placement: what happened, then what to do. Keyed by `LiveCodeClash`. */
export const LIVE_CODE_CLASH_COPY = {
  poster: 'The LiveCode lockup leaves the poster, so move it inward or make it smaller.',
  header: 'The LiveCode lockup overlaps the header row, so keep it at least 68 pt from the top.',
  plate: 'The LiveCode lockup overlaps the title or barcode, so keep its bottom above 106 pt.',
  footer: 'The LiveCode lockup overlaps the name and fields, so move it up.',
} as const;

export const LIVE_CODE_PLACEMENT_COPY = {
  title: 'LiveCode position',
  anchors: { 'top-left': 'Left', 'top-centre': 'Centre', 'top-right': 'Right' },
} as const;

/** The id of the LiveCode text module: first in a Google pass, and in the preview that mirrors it. */
export const GOOGLE_LIVE_CODE_MODULE_ID = 'live-code';
