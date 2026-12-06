/** The shared Checking pass indicator: words per phase, and the offline words per surface. */
export const SCAN_CHECKING_COPY = {
  checking: 'Checking pass',
  long: 'Still checking…',
  offline: {
    scanner: 'Offline',
    operator: "Can't reach the server",
    customer: 'Please see staff',
  },
} as const;
