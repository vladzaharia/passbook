// Seeds for the platform access-request operations. Same contract as example-seeds.ts: a partial value the
// sampler fits to the schema.
import { hex, IDS, T } from './example-world.ts';

const uuid = (seed: string): string => `0193a1b2-7c00-7000-8000-${hex(seed, 12)}`;
const SUMMARY = {
  id: uuid('access-request-tomas'),
  state: 'pending',
  name: 'Tomas Ortega',
  email: 'tomas@example.com',
  orgName: 'Northwind Climbing',
  plan: 'standard',
  size: 'under-500',
  submitCount: 1,
  createdAt: T.updated,
  lastSubmittedAt: T.updated,
};
const DETAIL = {
  ...SUMMARY,
  role: 'Owner',
  orgUrl: 'https://northwind.example.com',
  purpose: 'Membership cards for the climbing gym.',
  timeZone: 'America/Los_Angeles',
  declinedAt: null,
  declineMail: 'none',
  doneAt: null,
  invitations: [],
  flags: {
    userId: null,
    orgs: [{ id: IDS.org, name: 'Northwind Climbing', slug: 'northwind', via: 'website' }],
  },
};
const DECLINED = { ...DETAIL, state: 'declined', declinedAt: T.updated, declineMail: 'sent' };

export const ACCESS_REQUEST_SEEDS: Record<string, unknown> = {
  'platform-access-requests.getPlatformAccessRequests response': {
    items: [SUMMARY],
    nextCursor: null,
    pending: 1,
  },
  'platform-access-requests.getPlatformAccessRequestsById response': DETAIL,
  'platform-access-requests.postPlatformAccessRequestsByIdDecline request': { email: true },
  'platform-access-requests.postPlatformAccessRequestsByIdDecline response': DECLINED,
  'platform-access-requests.postPlatformAccessRequestsByIdReopen response': DETAIL,
};
