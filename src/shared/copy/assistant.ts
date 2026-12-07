export const AI_COPY = {
  unavailable: 'Ask Buddy is not available. Try again later.',
  paused: 'Ask Buddy is paused until next month.',
  exhausted: 'Out of Ask Buddy credits until they reset.',
  daily: 'Daily Ask Buddy limit reached. Try again tomorrow.',
  runActive: 'Ask Buddy is already working. Wait for it to finish.',
  proposalStale: 'The template changed since this proposal. Ask again.',
  privacy:
    'Your request, any image you add and the template it works on are sent to Anthropic to produce the result. Contact, address and credential fields of a pass are not sent. Anthropic does not train on it.',
} as const;

export const ASK_BUDDY_VISIBILITY = {
  hide: 'Hide for now',
  show: 'Show Ask Buddy',
} as const;
