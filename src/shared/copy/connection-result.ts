/** What a connection wizard says when it finishes. */
export const CONNECTION_RESULT_COPY = {
  provider: {
    connected: (provider: string) => `${provider} is connected`,
    another: 'Set up another',
  },
  outbound: {
    setUp: (host: string) => `${host} is set up`,
    another: 'Add another',
    delivered: (status: number, ms: number) => `Delivered · ${status} in ${ms} ms`,
    sends: (events: string) => `Sends ${events}`,
  },
} as const;
