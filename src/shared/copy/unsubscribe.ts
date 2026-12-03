/** The unsubscribe link in holder pass mail, and the page it opens. */
export const UNSUBSCRIBE_COPY = {
  link: 'Unsubscribe',
  title: 'Unsubscribe',
  confirm: 'Unsubscribe',
  done: 'You are unsubscribed.',
  doneLine: 'Pass emails from this organization stop. Sign-in emails still arrive.',
  invalid: 'This link does not work.',
  invalidLine: 'Use the link in a newer email.',
  ask: (org: string) => `Stop pass emails from ${org}?`,
} as const;
