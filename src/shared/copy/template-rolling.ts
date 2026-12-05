/** The template designer's Rolling code field (badge-login D10, BL18b). */
export const ROLLING_COPY = {
  title: 'Rolling code',
  toggle: 'Rolling',
  every: 'Every',
  needsScanCode: 'Needs a scan-code barcode.',
  badInterval: 'This interval is not allowed. Pick one or turn Rolling off.',
  includedFrom: (plan: string) => `Included from ${plan}`,
  seePlans: 'See plans',
  cadence: (period: string, window: string) => `every ${period} · works up to ${window}`,
  wallets: { google: 'Google', apple: 'Apple' },
} as const;
