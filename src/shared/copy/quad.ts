/** Words for the QuadCode. The name is open, so it lives here and nowhere else. */
export const QUAD_COPY = {
  name: 'QuadCode',
  label: 'QuadCode',
  reading: 'Typed code, in two groups of four:',
  replaced: 'This code was replaced. Use the newest one.',
  typeHint: 'Type the two groups of four.',
  kioskPrompt: 'Type your code',
  /** An offline typed code that is on the device's list: listed, not verified. */
  offlineListed: { headline: 'Listed', sub: 'Check their pass, then tap {action} to save it.' },
  liveHint: 'This code changes every few seconds.',
} as const;
