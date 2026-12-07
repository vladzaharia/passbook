/** Access requests in the Console: lines the server and the web both say. */
export const ACCESS_REQUESTS_COPY = {
  notPending: 'This request is not pending. Reload to see its state.',
  notDeclined: 'Only a declined request can be reopened.',
  exists: 'A newer request from this address is open.',
  notFound: 'This request no longer exists.',
  states: {
    pending: 'Pending',
    invited: 'Invited',
    done: 'Done',
    declined: 'Declined',
    all: 'All',
  },
  flags: {
    isUser: 'Already a user',
    orgMatch: 'Matches',
    planUnknown: 'Plan not offered',
  },
  actions: {
    setup: 'Set up account',
    decline: 'Decline',
    reopen: 'Reopen',
    delete: 'Delete',
    emailThem: 'Email them',
  },
  emptyPending: 'No pending requests',
  emptySearch: 'No matches',
  sentTimes: (n: number) => `Sent ${n} times`,
} as const;
