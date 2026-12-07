import { CATALOG_V1 } from '@/shared/catalog/v1.ts';
import { json, problem } from '@/web/lib/test-utils.tsx';

export const summary = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  state: 'pending',
  name: 'Maya Chen',
  email: 'maya@acme.example',
  orgName: 'Acme Gym',
  plan: 'standard',
  size: 'under-500',
  submitCount: 1,
  createdAt: 1_700_000_000_000,
  lastSubmittedAt: 1_700_100_000_000,
  ...over,
});

export const detail = (over: Record<string, unknown> = {}) => ({
  ...summary(),
  role: 'Owner',
  orgUrl: 'https://acme.example',
  purpose: 'Member passes',
  message: 'Hello there',
  timeZone: 'America/Los_Angeles',
  declinedAt: null,
  declineMail: 'none',
  doneAt: null,
  invitations: [],
  flags: { userId: null, orgs: [] },
  ...over,
});

const idp = {
  connected: true,
  state: 'ok',
  transport: 'service_binding',
  layout: 'v2',
  origin: null,
  setupBlock: [],
  issues: [],
  signup: null,
  client: null,
  mode: 'live',
  frozen: false,
  keyExpiresAt: null,
  problems: [],
  budget: {},
  lastScimAt: null,
  drift: {},
  breakerOpen: false,
  protectedMembers: true,
};

/** Admin handlers; `extra` overrides or adds API paths. */
export const handlers = (extra: Record<string, unknown> = {}, connected = true) => ({
  session: 'admin' as const,
  handlers: {
    '/api/v1/platform/idp': () =>
      connected ? json(idp) : problem(503, 'IDP_UNAVAILABLE', 'Not connected.'),
    '/api/v1/catalog': () => json(CATALOG_V1),
    '/api/v1/platform/access-requests': () =>
      json({ items: [summary()], nextCursor: null, pending: 1 }),
    '/api/v1/platform/access-requests/r1': () => json(detail()),
    ...extra,
  } as never,
});
