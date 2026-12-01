/** Words on the plan ticket. Shared with statements (SSR and email) later. */
export const PLAN_SLEEVE_COPY = {
  stamp: {
    paid: 'Paid',
    atLimit: 'At limit',
    overLimit: 'Over limit',
    paused: 'Paused',
    onHold: 'On hold',
    pending: 'Pending',
  },
  row: {
    livePasses: 'Live passes',
    passesIssued: 'Passes issued',
    emails: 'Emails',
  },
  soft: {
    pass_updates: 'Pass updates',
    scans: 'Scans',
    api_calls: 'API calls',
    webhook_deliveries: 'Webhook deliveries',
  },
  per: { month: 'a month', year: 'a year' },
  busiestDay: 'busiest day',
  upTo: 'up to',
  plan: 'Current plan',
  usage: 'Usage',
  limits: 'Limits',
  included: 'What is included',
  price: 'Price',
  since: 'Since',
  soFar: 'so far',
  noLimit: 'No limit',
  nearLimit: 'Near limit',
  atLimit: 'At limit',
  over: 'over',
  of: 'of',
} as const;

export type SleeveStampKey = keyof typeof PLAN_SLEEVE_COPY.stamp;
