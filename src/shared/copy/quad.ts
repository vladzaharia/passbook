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
  reset: {
    section: 'QuadCodes',
    row: 'Every pass',
    action: 'Reset QuadCodes',
    title: 'Reset QuadCodes?',
    confirm: 'Reset',
    failed: 'Could not follow the reset',
    description:
      'Every pass gets a new QuadCode and wallet passes update. Printed and guest codes are unchanged. Remove a lost device first; a reset does not sign devices out.',
    running: (done: number, total: number) => `Resetting QuadCodes: ${done} of ${total}`,
    cooldown: (opens: string) => `QuadCodes were reset recently. Reset again after ${opens}.`,
    kept: (n: number) =>
      `${n} ${n === 1 ? 'pass has' : 'passes have'} no QuadCode or kept the old one. Give them a new code.`,
    done: (total: number) => `QuadCodes reset for ${total} ${total === 1 ? 'pass' : 'passes'}`,
  },
  liveHint: 'This code changes every few seconds.',
} as const;
