import type { AccessSize } from '../contracts/access-request.ts';

/** Request access: the lines the form and the server both say. */
export const ACCESS_COPY = {
  name: 'Enter your name.',
  email: 'Enter a valid email address.',
  org: 'Enter your organization.',
  purpose: 'Choose what the pass is for.',
  message: 'Keep the message under 600 characters, in plain text.',
  role: 'Enter your role in one line.',
  orgUrl: 'Enter a website like example.com.',
  size: 'Choose a size.',
  roleLabel: 'Role',
  orgUrlLabel: 'Website',
  sizeLabel: 'Members or visitors a year',
  planLabel: 'Plan',
  planUnsure: 'Not sure',
  declineSubject: 'Your PassBook access request',
  declineBody: 'Thanks for asking. We cannot set up an account for you right now.',
  back: 'Back to the form',
  invalid: 'Check the form and try again.',
  tooLarge: 'That request is too long. Shorten it and try again.',
  tooMany: 'Too many requests. Try again in a minute.',
  verify: 'We could not verify this browser. Email support@passbook.mobile.',
  unavailable: 'Your request was not sent. Email support@passbook.mobile.',
} as const;

export const SIZE_LABELS: Record<AccessSize, string> = {
  'under-500': 'Under 500',
  '500-5000': '500 to 5,000',
  '5000-50000': '5,000 to 50,000',
  'over-50000': 'More than 50,000',
  unsure: 'Not sure',
};
