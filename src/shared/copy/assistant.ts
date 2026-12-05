export const AI_COPY = {
  unavailable: 'The assistant is not available. Try again later.',
  paused: 'The assistant is paused until next month.',
  exhausted: 'Out of assistant credits until they reset.',
  daily: 'Daily assistant limit reached. Try again tomorrow.',
  runActive: 'The assistant is already working. Wait for it to finish.',
  proposalStale: 'The template changed since this proposal. Ask again.',
  privacy:
    'Your request, any image you add and the template it works on are sent to Anthropic to produce the result. Contact, address and credential fields of a pass are not sent. Anthropic does not train on it.',
} as const;
