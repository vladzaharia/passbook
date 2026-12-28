import { QUAD_COPY } from './quad.ts';

/** Scanner results produced on this device only. */
export const LOCAL_REASON_COPY = {
  network: { headline: 'Offline', sub: 'Not checked. Hold them and scan again.' },
  timeout: { headline: 'No answer', sub: 'Not checked. Hold them and scan again.' },
  unconfirmed: { headline: 'Not confirmed', sub: "Checking again when you're back online." },
  still_unconfirmed: { headline: 'Still not confirmed', sub: 'Check Recent before trying again.' },
  server: { headline: 'Something went wrong', sub: 'Scan again.' },
  rate_limited: { headline: 'Too many scans', sub: 'Try again in {seconds} s.' },
  forbidden: { headline: 'Not allowed', sub: "This device can't do that. Ask a manager." },
  saved_offline: { headline: '{action}', sub: 'Saved offline' },
  basic_listed: { headline: 'Basic · on list', sub: 'Saved offline' },
  basic_unverified: { headline: 'Basic · unverified', sub: 'Saved offline' },
  basic_repeat: { headline: 'Already read', sub: 'No new entry' },
  offline_decide: {
    headline: 'Offline',
    sub: 'Check it by eye. Tap {action} to save it for later.',
  },
  quad_listed: QUAD_COPY.offlineListed,
  not_listed: { headline: 'Not found', sub: 'Not on the offline list from {time}.' },
  add_link: { headline: 'Add-to-Wallet link', sub: 'Ask them to open the pass in Wallet.' },
} as const;
