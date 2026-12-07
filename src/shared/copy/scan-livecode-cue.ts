/** The LiveCode cue on the scanner's result sheet: the wordmark, then one status word. */
export const LIVE_CODE_CUE_COPY = {
  word: 'LiveCode',
  /** Read out with the verdict when the seal shows. */
  sealLine: 'Verified by LiveCode',
  status: {
    verified: 'verified',
    expected: 'expected',
    expired: 'expired',
    unverified: 'not checked',
    offline: 'not checked · offline',
    refused: 'refused',
  },
  /** Another accepted code admitted the pass: no wordmark. */
  other: 'Other code',
} as const;

export type LiveCodeCueStatus = keyof typeof LIVE_CODE_CUE_COPY.status | 'other';
