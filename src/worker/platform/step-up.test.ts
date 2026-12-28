import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { createApp } from '../app.ts';
import { requireCaller } from './auth.ts';
import { type AppBindings, requestContext } from './context.ts';
import type { AppEnv } from './env.ts';
import { handleError } from './error-handler.ts';
import { buildOpenApiDocument } from './openapi-document.ts';
import { stepUpOf, stepUpStartFor } from './sign-in-guard.ts';

const ORIGIN = 'https://wallet.test';
const MIN = 60_000;

async function callGuard(
  auth: Parameters<typeof requireCaller>[0],
  headers: Record<string, string>,
  fake = fakeAuth(ORIGIN),
) {
  const app = new Hono<AppBindings>();
  app.use('*', requestContext({ stores: fake.stores }));
  app.onError(handleError);
  app.get('/api/v1/x', requireCaller(auth), (c) => c.json({ ok: true }));
  const res = await app.request(`${ORIGIN}/api/v1/x`, { headers }, env as AppEnv);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('step-up at the route guard', () => {
  const auth = { human: true, stepUp: { maxAgeSec: 600 } } as const;

  it('lets a fresh sign-in through', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status } = await callGuard(
      auth,
      fake.session({ authTime: Date.now() - 5 * MIN }),
      fake,
    );
    expect(status).toBe(200);
  });

  it('refuses a stale sign-in and names the way back', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status, body } = await callGuard(
      auth,
      {
        ...fake.session({ authTime: Date.now() - 11 * MIN }),
        referer: `${ORIGIN}/admin/o/o1/members?x=1`,
      },
      fake,
    );
    expect(status).toBe(403);
    expect(body.code).toBe('STEP_UP_REQUIRED');
    expect(body.signInUrl).toBe(
      `/auth/oidc/start?prompt=login&max_age=0&next=${encodeURIComponent('/admin/o/o1/members?x=1')}`,
    );
  });

  it('refuses a session with no auth_time', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status, body } = await callGuard(auth, fake.session({ authTime: null }), fake);
    expect(status).toBe(403);
    expect(body.code).toBe('STEP_UP_REQUIRED');
    expect(body.signInUrl).toContain('next=%2Fadmin');
  });

  it('ignores a Referer from another origin', async () => {
    const fake = fakeAuth(ORIGIN);
    const { body } = await callGuard(
      auth,
      { ...fake.session({ authTime: null }), referer: 'https://evil.test/admin' },
      fake,
    );
    expect(body.signInUrl).toContain('next=%2Fadmin');
    expect(String(body.signInUrl)).not.toContain('evil');
  });

  it('sends a break-glass session back to the token page', async () => {
    const fake = fakeAuth(ORIGIN);
    const { body } = await callGuard(
      auth,
      fake.session({ amr: 'breakglass', authTime: Date.now() - 30 * MIN }),
      fake,
    );
    expect(body.code).toBe('STEP_UP_REQUIRED');
    expect(body.signInUrl).toBe('/auth/breakglass?next=%2Fadmin');
  });

  it('never asks an API key', async () => {
    const fake = fakeAuth(ORIGIN);
    const { status } = await callGuard(
      { scope: 'passes:read', stepUp: { maxAgeSec: 600 } },
      fake.apiKey({ scopes: ['passes:read'] }),
      fake,
    );
    expect(status).toBe(200);
  });
});

// Every sensitive route, called with a stale admin session. A route missing from this list has no
// step-up, and one in it that loses it fails here.
const STALE = Date.now() - 60 * MIN;

// A pending invitation into an administering role, and one into a read-only role, for the resend guard.
beforeAll(async () => {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO orgs (id, slug, name, created_at, updated_at) VALUES ('o1', 'o1', 'O1', 1, 1)",
  ).run();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users (id, primary_email, created_at) VALUES ('user-1', 'step-up-user@example.test', 1)",
  ).run();
  for (const [id, roles] of [
    ['inv-admin', '["org_admin"]'],
    ['inv-read', '["read_only"]'],
  ] as const)
    await env.DB.prepare(
      `INSERT OR IGNORE INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at)
       VALUES (?, 'o1', ?, ?, ?, 1, 9999999999999)`,
    )
      .bind(id, `${id}@example.test`, roles, `hash-${id}`)
      .run();
});
const INVITE = { email: 'new@example.test', roles: ['org_admin'] };
const manyIds = Array.from({ length: 26 }, (_, i) => `p${i}`);
const SENSITIVE: [string, string, unknown?][] = [
  ['POST', '/api/v1/passes/bulk', { orgId: 'o1', action: 'void', ids: manyIds }],
  ['POST', '/api/v1/passes/bulk', { orgId: 'o1', action: 'unvoid', ids: manyIds }],
  ['POST', '/api/v1/passes/bulk', { orgId: 'o1', action: 'remove', ids: manyIds }],
  [
    'POST',
    '/api/v1/passes/bulk',
    { orgId: 'o1', action: 'unvoid', selection: { filter: {}, expectCount: 26 } },
  ],
  [
    'POST',
    '/api/v1/passes/bulk',
    { orgId: 'o1', action: 'void', selection: { filter: {}, expectCount: 26 } },
  ],
  [
    'POST',
    '/api/v1/passes/bulk-runs',
    { orgId: 'o1', action: 'void', selection: { filter: {}, expectCount: 500 } },
  ],
  [
    'POST',
    '/api/v1/broadcasts',
    { orgId: 'o1', kind: 'change', patch: { $void: true }, target: { passIds: manyIds } },
  ],
  [
    'PATCH',
    '/api/v1/broadcasts/b1',
    { orgId: 'o1', kind: 'change', patch: { $void: true }, target: { passIds: manyIds } },
  ],
  ['POST', '/api/v1/connections/c1/void-hold', { action: 'confirm' }],
  [
    'POST',
    '/api/v1/api-keys',
    { orgId: null, name: 'k', kind: 'platform', scopes: ['passes:read'] },
  ],
  [
    'POST',
    '/api/v1/api-keys',
    { orgId: 'o1', name: 'k', kind: 'service', scopes: ['scanning:admin'] },
  ],
  [
    'POST',
    '/api/v1/api-keys',
    { orgId: 'o1', name: 'k', kind: 'personal', scopes: ['passes:read'] },
  ],
  ['POST', '/api/v1/api-keys/k1/rotate', { orgId: 'o1' }],
  ['POST', '/api/v1/orgs/o1/close', {}],
  ['POST', '/api/v1/passes/p1/personalization/reset'],
  ['POST', '/api/v1/orgs/o1/reopen'],
  ['POST', '/api/v1/orgs/o1/exports'],
  ['POST', '/api/v1/orgs/o1/exports/e1/link'],
  ['POST', '/api/v1/orgs/o1/invitations', INVITE],
  ['POST', '/api/v1/orgs/o1/invitations/inv-admin/resend'],
  ['PATCH', '/api/v1/orgs/o1/memberships/m1', { roles: ['org_admin'] }],
  ['PATCH', '/api/v1/orgs/o1/memberships/m1', { roles: ['integration_admin'] }],
  [
    'POST',
    '/api/v1/orgs/o1/invitations',
    { email: 'new@example.test', roles: ['integration_admin'] },
  ],
  ['POST', '/api/v1/orgs/o1/identities/apple', {}],
  ['POST', '/api/v1/orgs/o1/brands', { name: 'Kids Club' }],
  ['POST', '/api/v1/identities', {}],
  ['POST', '/api/v1/identities/i1/rotate', {}],
  ['PUT', '/api/v1/identities/i1/push-key', {}],
  ['POST', '/api/v1/identities/i1/revoke-certificate', {}],
  [
    'POST',
    '/api/v1/webhook-endpoints',
    { url: 'https://example.test/h', eventTypes: ['pass.created'] },
  ],
  ['PATCH', '/api/v1/webhook-endpoints/w1', { url: 'https://example.test/h' }],
  ['PATCH', '/api/v1/webhook-endpoints/w1', { eventTypes: ['pass.created'] }],
  ['POST', '/api/v1/webhook-endpoints/w1/secret', {}],
  ['POST', '/api/v1/webhook-endpoints/w1/captures/secret'],
  ['POST', '/api/v1/connections', { orgId: 'o1', secrets: { token: 'x' } }],
  ['PATCH', '/api/v1/connections/c1', { webhookSecret: 'a'.repeat(20) }],
  ['PATCH', '/api/v1/connections/c1', { secrets: { token: 'x' } }],
  ['PATCH', '/api/v1/connections/c1', { config: { host: 'https://example.test' } }],
  ['PATCH', '/api/v1/connections/c1', { mode: 'webhook' }],
  ['POST', '/api/v1/connections/c1/webhook-secret'],
  ['PUT', '/api/v1/settings', { scope: 'platform', values: { 'auth.consoleEmailUntil': null } }],
  ['PUT', '/api/v1/settings', { scope: 'platform', values: { 'oidc.trustEmail': true } }],
  ['PUT', '/api/v1/settings', { scope: 'platform', values: { 'retention.auditDays': 400 } }],
  ['PUT', '/api/v1/settings', { scope: 'platform', values: { 'scan.pinOnly': false } }],
  ['PUT', '/api/v1/settings', { scope: 'org:o1', values: { 'scan.pinOnly': false } }],
  ['PUT', '/api/v1/settings', { scope: 'platform', values: { 'support.email': 'a@example.test' } }],
  ['POST', '/api/v1/platform/wallet-credentials/w1/rotate-key'],
  ['POST', '/api/v1/me/profile/sharing/receipt/preview', { locator: '1'.repeat(32) }],
  ['POST', '/api/v1/nfc/tag-jobs', { compact: true }],
  ['POST', '/api/v1/nfc/keysets/k1/rotate', {}],
  ['POST', '/api/v1/nfc/keysets/k1/import', { csv: 'x', replace: true, dryRun: false }],
  ['POST', '/api/v1/users/u1/emails', { email: 'x@example.test' }],
  // Scanner credentials: a pairing code, a till token, a PIN, a Manager role.
  ['POST', '/api/v1/scanners', { orgId: 'o1', name: 'Door', kind: 'device' }],
  ['POST', '/api/v1/scanners/s1/pairing'],
  ['POST', '/api/v1/scanners/s1/token'],
  ['POST', '/api/v1/scanners/s1/pair-here'],
  ['POST', '/api/v1/scan-staff', { orgId: 'o1', name: 'Jo', role: 'door' }],
  ['POST', '/api/v1/scan-staff/s1/reset-pin'],
  ['PATCH', '/api/v1/scan-staff/s1', { role: 'manager' }],
  ['POST', '/api/v1/scanning-sessions/s1/devices', {}],
  ['POST', '/api/v1/scanning-sessions/setup', {}],
  ['POST', '/api/v1/scan-setups', {}],
];

// Calls that must not be asked: the same routes without the sensitive part.
const NOT_ASKED: [string, string, unknown][] = [
  ['POST', '/api/v1/passes/bulk', { orgId: 'o1', action: 'void', ids: manyIds.slice(0, 25) }],
  ['POST', '/api/v1/passes/bulk', { orgId: 'o1', action: 'unvoid', ids: manyIds.slice(0, 25) }],
  ['POST', '/api/v1/passes/bulk', { orgId: 'o1', action: 'send_email', ids: manyIds }],
  [
    'POST',
    '/api/v1/passes/bulk-runs',
    { orgId: 'o1', action: 'send_email', selection: { filter: {}, expectCount: 500 } },
  ],
  [
    'POST',
    '/api/v1/broadcasts',
    { orgId: 'o1', kind: 'change', patch: { $design: true }, target: { passIds: manyIds } },
  ],
  ['PATCH', '/api/v1/connections/c1', { name: 'Renamed' }],
  ['POST', '/api/v1/connections/c1/void-hold', { action: 'discard' }],
  ['PATCH', '/api/v1/webhook-endpoints/w1', { description: 'x' }],
  ['POST', '/api/v1/orgs/o1/invitations', { email: 'new@example.test', roles: ['read_only'] }],
  ['POST', '/api/v1/orgs/o1/invitations/inv-read/resend', undefined],
  ['PATCH', '/api/v1/orgs/o1/memberships/m1', { roles: ['pass_operator'] }],
  ['PUT', '/api/v1/settings', { scope: 'platform', values: { 'email.senderName': 'X' } }],
  ['POST', '/api/v1/nfc/keysets/k1/import', { csv: 'x', replace: true, dryRun: true }],
  ['POST', '/api/v1/nfc/tag-jobs', { kind: 'write' }],
  ['POST', '/api/v1/nfc/keysets/k1/import', { csv: 'x', dryRun: false }],
  ['POST', '/api/v1/scanners', { orgId: 'o1', name: 'Till', kind: 'terminal' }],
  ['PATCH', '/api/v1/scan-staff/s1', { role: 'door' }],
  ['POST', '/api/v1/scanning-sessions/setup?dryRun=true', {}],
  // Asked only when an organization is on the preset (presets.test.ts holds that side).
  [
    'PUT',
    '/api/v1/platform/entitlement-presets',
    { preset: 'trial', expectedRevision: 1, values: {} },
  ],
];

// One app per fake: building the app (every route) costs more than the request.
const routeFake = fakeAuth(ORIGIN);
const apps = new WeakMap<object, ReturnType<typeof createApp>>();
const appFor = (fake: ReturnType<typeof fakeAuth>) => {
  const known = apps.get(fake);
  if (known) return known;
  const app = createApp({ stores: fake.stores });
  apps.set(fake, app);
  return app;
};

async function codeOf(
  fake: ReturnType<typeof fakeAuth>,
  headers: Record<string, string>,
  [method, path, body]: [string, string, unknown?],
) {
  const res = await appFor(fake).request(
    `${ORIGIN}${path}`,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env as AppEnv,
  );
  return { status: res.status, code: ((await res.json()) as { code?: string }).code };
}

type StepUpDoc = { paths: Record<string, Record<string, { 'x-step-up'?: unknown }>> };

describe('step-up route inventory', () => {
  it.each(SENSITIVE)('%s %s asks for a fresh sign-in', async (method, path, body) => {
    const fake = routeFake;
    const got = await codeOf(fake, fake.session({ roles: ['admin', 'user'], authTime: STALE }), [
      method,
      path,
      body,
    ]);
    expect(got).toEqual({ status: 403, code: 'STEP_UP_REQUIRED' });
  });

  it.each(NOT_ASKED)('%s %s with no sensitive field is not asked', async (method, path, body) => {
    const fake = routeFake;
    const got = await codeOf(fake, fake.session({ roles: ['admin', 'user'], authTime: STALE }), [
      method,
      path,
      body,
    ]);
    expect(got.code).not.toBe('STEP_UP_REQUIRED');
  });

  it.each(SENSITIVE)('%s %s never asks an API key', async (method, path, body) => {
    const fake = routeFake;
    const got = await codeOf(
      fake,
      fake.apiKey({
        orgId: 'o1',
        scopes: ['api-keys:write', 'connections:write', 'webhooks:manage', 'passes:write'],
      }),
      [method, path, body],
    );
    expect(got.code).not.toBe('STEP_UP_REQUIRED');
  });

  // The one list of routes that ask, read from the guards themselves. A new one shows here in review.
  const app = appFor(routeFake);
  const declared = app.routes
    .filter((r) => stepUpOf(r.handler))
    .map((r) => `${r.method} ${r.path}`)
    .sort();

  it('lists every route that asks', () => {
    expect(declared).toMatchInlineSnapshot(`
      [
        "DELETE /api/v1/connections/:id/zapier-hooks/:hookId",
        "DELETE /api/v1/developer/sandbox",
        "DELETE /api/v1/identities/:id/push-key",
        "DELETE /api/v1/me/admission-preselections/:id",
        "DELETE /api/v1/me/profile/photo",
        "DELETE /api/v1/orgs/:id",
        "DELETE /api/v1/orgs/:id/billing/purchases/:pid",
        "DELETE /api/v1/orgs/:id/billing/scheduled-change",
        "DELETE /api/v1/orgs/:id/developers/:userId",
        "DELETE /api/v1/orgs/:id/scim-token",
        "DELETE /api/v1/platform/access-requests/:id",
        "DELETE /api/v1/platform/idp/groups/:key",
        "DELETE /api/v1/platform/idp/groups/:key/members/:id",
        "DELETE /api/v1/platform/idp/groups/:key/rules/:id",
        "DELETE /api/v1/platform/idp/groups/platform_admin/members/:id",
        "DELETE /api/v1/platform/invitations/:id",
        "DELETE /api/v1/users/:id/emails/:email",
        "DELETE /api/v1/users/:id/holds/:role",
        "DELETE /api/v1/users/:id/platform-admin",
        "DELETE /api/v1/users/:id/sessions/:sessionId",
        "GET /api/v1/me/admission-preselections",
        "GET /api/v1/me/data-requests/profile",
        "GET /api/v1/me/data-requests/profile/export",
        "GET /api/v1/me/profile/corrections",
        "GET /api/v1/me/profile/history",
        "GET /api/v1/me/profile/photos",
        "GET /api/v1/me/profile/photos/:id",
        "GET /api/v1/nfc/orgs/:orgId/carriers/stock/:passId",
        "GET /api/v1/platform/billing/linkage",
        "GET /api/v1/platform/billing/quotes",
        "GET /api/v1/platform/billing/quotes/:id",
        "GET /api/v1/platform/idp/groups/:key/claims",
        "GET /api/v1/platform/orgs/:id/billing/overlay",
        "GET /api/v1/users/:id/claims",
        "GET /api/v1/users/profile-corrections/subject/:userId",
        "PATCH /api/v1/broadcasts/:id",
        "PATCH /api/v1/connections/:id",
        "PATCH /api/v1/me/profile",
        "PATCH /api/v1/orgs/:id/memberships/:membershipId",
        "PATCH /api/v1/orgs/:orgId/brands/:brandId",
        "PATCH /api/v1/platform/billing/quotes/:id",
        "PATCH /api/v1/platform/idp/groups/:key",
        "PATCH /api/v1/platform/idp/groups/:key/claims",
        "PATCH /api/v1/scan-staff/:id",
        "PATCH /api/v1/users/:id/claims",
        "PATCH /api/v1/webhook-endpoints/:id",
        "POST /api/v1/api-keys",
        "POST /api/v1/api-keys/:id/rotate",
        "POST /api/v1/broadcasts",
        "POST /api/v1/cli/sessions/:id/approve",
        "POST /api/v1/cli/sessions/:id/deny",
        "POST /api/v1/connections",
        "POST /api/v1/connections/:id/oauth/revoke",
        "POST /api/v1/connections/:id/oauth/start",
        "POST /api/v1/connections/:id/probe",
        "POST /api/v1/connections/:id/void-hold",
        "POST /api/v1/connections/:id/webhook-secret",
        "POST /api/v1/connections/:id/zapier-key",
        "POST /api/v1/data-requests",
        "POST /api/v1/data-requests/:id/approve",
        "POST /api/v1/data-requests/:id/decline",
        "POST /api/v1/data-requests/:id/extend",
        "POST /api/v1/data-requests/:id/withdraw",
        "POST /api/v1/developer/device-passes",
        "POST /api/v1/developer/device-passes/:id/again",
        "POST /api/v1/developer/device-passes/:id/code",
        "POST /api/v1/developer/sandbox/recreate",
        "POST /api/v1/developer/sandbox/reopen",
        "POST /api/v1/developer/sandbox/reset",
        "POST /api/v1/identities",
        "POST /api/v1/identities/:id/renew",
        "POST /api/v1/identities/:id/retire",
        "POST /api/v1/identities/:id/revoke-certificate",
        "POST /api/v1/identities/:id/rotate",
        "POST /api/v1/me/admission-preselections",
        "POST /api/v1/me/admission-preselections/guest-options",
        "POST /api/v1/me/admission-preselections/invite",
        "POST /api/v1/me/admission-preselections/invite-status",
        "POST /api/v1/me/admission-preselections/preview",
        "POST /api/v1/me/data-requests/profile",
        "POST /api/v1/me/profile/corrections",
        "POST /api/v1/me/profile/corrections/:id/cancel",
        "POST /api/v1/me/profile/passes/:id/beneficiaries",
        "POST /api/v1/me/profile/passes/:id/cards",
        "POST /api/v1/me/profile/passes/:id/carriers",
        "POST /api/v1/me/profile/passes/:id/delegations",
        "POST /api/v1/me/profile/passes/:id/delegations/:delegationId/revoke",
        "POST /api/v1/me/profile/passes/:id/delegations/accept",
        "POST /api/v1/me/profile/passes/:id/invitations",
        "POST /api/v1/me/profile/passes/:id/test-enrollment",
        "POST /api/v1/me/profile/passes/seat-preview",
        "POST /api/v1/me/profile/photos",
        "POST /api/v1/me/profile/sharing/:id",
        "POST /api/v1/me/profile/sharing/:id/desk-authorize",
        "POST /api/v1/me/profile/sharing/:id/desk-preview",
        "POST /api/v1/me/profile/sharing/:id/desk-reset",
        "POST /api/v1/me/profile/sharing/:id/sample",
        "POST /api/v1/me/profile/sharing/receipt/preview",
        "POST /api/v1/me/profile/sharing/visit/decision",
        "POST /api/v1/me/profile/sharing/visit/preview",
        "POST /api/v1/nfc/keysets/:id/disable",
        "POST /api/v1/nfc/keysets/:id/import",
        "POST /api/v1/nfc/keysets/:id/keys/:version/revoke",
        "POST /api/v1/nfc/keysets/:id/reenrol",
        "POST /api/v1/nfc/keysets/:id/rotate",
        "POST /api/v1/nfc/orgs/:orgId/carriers",
        "POST /api/v1/nfc/orgs/:orgId/carriers/handoffs",
        "POST /api/v1/nfc/orgs/:orgId/carriers/issues",
        "POST /api/v1/nfc/record-catalogs",
        "POST /api/v1/nfc/record-catalogs/:id/approve",
        "POST /api/v1/nfc/record-catalogs/assignments",
        "POST /api/v1/nfc/record-catalogs/issue",
        "POST /api/v1/nfc/record-catalogs/trust",
        "POST /api/v1/nfc/record-catalogs/trust/:id/approve",
        "POST /api/v1/nfc/record-catalogs/trust/:id/compromise",
        "POST /api/v1/nfc/tag-jobs",
        "POST /api/v1/operations/:id/cancel",
        "POST /api/v1/operations/:id/retry",
        "POST /api/v1/orgs/:id/billing/close",
        "POST /api/v1/orgs/:id/billing/event-passes",
        "POST /api/v1/orgs/:id/billing/plan-change",
        "POST /api/v1/orgs/:id/billing/plan-change/undo",
        "POST /api/v1/orgs/:id/billing/purchases",
        "POST /api/v1/orgs/:id/billing/purchases/preview",
        "POST /api/v1/orgs/:id/credentials/revoke",
        "POST /api/v1/orgs/:id/developer-invitations",
        "POST /api/v1/orgs/:id/invitations",
        "POST /api/v1/orgs/:id/invitations/:invitationId/resend",
        "POST /api/v1/orgs/:id/scim-token",
        "POST /api/v1/orgs/:id/sso/check",
        "POST /api/v1/orgs/:id/status",
        "POST /api/v1/orgs/:orgId/brands",
        "POST /api/v1/orgs/:orgId/close",
        "POST /api/v1/orgs/:orgId/exports",
        "POST /api/v1/orgs/:orgId/exports/:exportId/link",
        "POST /api/v1/orgs/:orgId/identities/apple",
        "POST /api/v1/orgs/:orgId/reopen",
        "POST /api/v1/orgs/:orgId/wallet-accounts/google/:credentialId/retire",
        "POST /api/v1/orgs/:orgId/wallet-accounts/google/managed",
        "POST /api/v1/orgs/:orgId/wallet-enrolments/:provider/revoke",
        "POST /api/v1/passes/:id/personalization/reset",
        "POST /api/v1/passes/:id/resend-email",
        "POST /api/v1/passes/:id/rotate-link",
        "POST /api/v1/passes/bulk",
        "POST /api/v1/passes/bulk-runs",
        "POST /api/v1/platform/access-requests/:id/decline",
        "POST /api/v1/platform/access-requests/:id/reopen",
        "POST /api/v1/platform/alerts/test",
        "POST /api/v1/platform/apple/identities",
        "POST /api/v1/platform/apple/identities/:id/default",
        "POST /api/v1/platform/apple/identity-moves",
        "POST /api/v1/platform/apple/identity-moves/:moveId/arm",
        "POST /api/v1/platform/billing/linkage/:id/combine",
        "POST /api/v1/platform/billing/linkage/:id/dismiss",
        "POST /api/v1/platform/billing/quotes",
        "POST /api/v1/platform/billing/quotes/:id/accept",
        "POST /api/v1/platform/billing/quotes/:id/expire",
        "POST /api/v1/platform/billing/quotes/:id/send",
        "POST /api/v1/platform/billing/quotes/estimate",
        "POST /api/v1/platform/billing/statements/:sid/approve",
        "POST /api/v1/platform/billing/statements/:sid/issue",
        "POST /api/v1/platform/billing/statements/:sid/mark-failed",
        "POST /api/v1/platform/billing/statements/:sid/mark-invoiced",
        "POST /api/v1/platform/billing/statements/:sid/mark-paid",
        "POST /api/v1/platform/billing/statements/:sid/refund",
        "POST /api/v1/platform/billing/statements/:sid/reissue",
        "POST /api/v1/platform/billing/statements/:sid/rerate",
        "POST /api/v1/platform/billing/statements/:sid/void",
        "POST /api/v1/platform/billing/statements/:sid/write-off",
        "POST /api/v1/platform/catalog/versions/:id/publish",
        "POST /api/v1/platform/catalog/versions/:id/publish/cancel",
        "POST /api/v1/platform/catalog/versions/:id/retire",
        "POST /api/v1/platform/cli-tokens/revoke",
        "POST /api/v1/platform/device-passes/unblock",
        "POST /api/v1/platform/device-passes/void",
        "POST /api/v1/platform/idp/freeze",
        "POST /api/v1/platform/idp/groups",
        "POST /api/v1/platform/idp/groups/:key/members",
        "POST /api/v1/platform/idp/groups/:key/rules",
        "POST /api/v1/platform/idp/groups/ensure",
        "POST /api/v1/platform/idp/groups/platform_admin/members",
        "POST /api/v1/platform/idp/reconcile",
        "POST /api/v1/platform/idp/scim-breaker/clear",
        "POST /api/v1/platform/idp/scim-token/revoke",
        "POST /api/v1/platform/idp/scim-token/rotate",
        "POST /api/v1/platform/idp/setup",
        "POST /api/v1/platform/invitations",
        "POST /api/v1/platform/invitations/:id/resend",
        "POST /api/v1/platform/orgs/:id/billing/credits",
        "POST /api/v1/platform/orgs/:id/billing/credits/:creditId/revoke",
        "POST /api/v1/platform/orgs/:id/billing/event-passes/:pid/start",
        "POST /api/v1/platform/orgs/:id/billing/overlay",
        "POST /api/v1/platform/orgs/:id/billing/plan",
        "POST /api/v1/platform/orgs/:id/security-notice",
        "POST /api/v1/platform/wallet-credentials/:id/rotate-key",
        "POST /api/v1/platform/wallet-release/:provider/:mode/enable-ready",
        "POST /api/v1/scan-setups",
        "POST /api/v1/scan-staff",
        "POST /api/v1/scan-staff/:id/badge-pin/reset",
        "POST /api/v1/scan-staff/:id/badges",
        "POST /api/v1/scan-staff/:id/badges/:badgeId/setup-code",
        "POST /api/v1/scan-staff/:id/reset-pin",
        "POST /api/v1/scan-staff/:id/training/reset-practice",
        "POST /api/v1/scan-staff/:id/training/sign-off",
        "POST /api/v1/scan-staff/:id/training/undo-sign-off",
        "POST /api/v1/scanners",
        "POST /api/v1/scanners/:id/pair-here",
        "POST /api/v1/scanners/:id/pairing",
        "POST /api/v1/scanners/:id/token",
        "POST /api/v1/scanning-sessions/:id/devices",
        "POST /api/v1/scanning-sessions/:id/devices/:deviceId/type",
        "POST /api/v1/scanning-sessions/:id/devices/type",
        "POST /api/v1/scanning-sessions/setup",
        "POST /api/v1/users/:id/emails",
        "POST /api/v1/users/:id/emails/:email/primary",
        "POST /api/v1/users/:id/offboard",
        "POST /api/v1/users/:id/platform-admin",
        "POST /api/v1/users/:id/roles",
        "POST /api/v1/users/:id/roles/:role/remove-external",
        "POST /api/v1/users/:id/sessions/revoke",
        "POST /api/v1/users/profile-corrections/:id/review",
        "POST /api/v1/users/profile-corrections/reviewers",
        "POST /api/v1/webhook-endpoints",
        "POST /api/v1/webhook-endpoints/:id/captures/secret",
        "POST /api/v1/webhook-endpoints/:id/secret",
        "PUT /api/v1/identities/:id/push-key",
        "PUT /api/v1/me/profile/photos/:id",
        "PUT /api/v1/orgs/:id/billing/overage-cap",
        "PUT /api/v1/orgs/:id/sso",
        "PUT /api/v1/orgs/:orgId/wallet-enrolments/:provider",
        "PUT /api/v1/platform/entitlement-presets",
        "PUT /api/v1/platform/orgs/:id/entitlements",
        "PUT /api/v1/platform/settings",
        "PUT /api/v1/platform/wallet-credentials",
        "PUT /api/v1/scan-staff/:id/desk-permissions",
        "PUT /api/v1/settings",
      ]
    `);
  });

  let docCache: StepUpDoc | undefined;
  const openApiDoc = () => (docCache ??= buildOpenApiDocument(app) as unknown as StepUpDoc);

  it('marks them in the OpenAPI document', () => {
    const doc = openApiDoc();
    expect(doc.paths['/api/v1/api-keys']?.post?.['x-step-up']).toEqual({
      maxAgeSec: 600,
      conditional: false,
    });
    expect(doc.paths['/api/v1/connections/{id}']?.patch?.['x-step-up']).toEqual({
      maxAgeSec: 600,
      conditional: true,
    });
  });

  // A route that mints, reveals or rotates a secret must ask, or be named here with the reason.
  const SECRET_PATH = /secret|rotate|reveal|revoke-certificate|push-key|\/api-keys$/;
  const EXEMPT: Record<string, string> = {
    // Capability links for holders and joiners, not credentials of the org.
    'POST /api/v1/passes/{id}/rotate-link': 'holder link',
    'POST /api/v1/bundles/{id}/rotate-link': 'holder link',
    'POST /api/v1/join-links/{templateId}/rotate': 'join link',
  };
  it('leaves no secret-minting route without it', () => {
    const doc = openApiDoc();
    const missing: string[] = [];
    for (const [path, item] of Object.entries(doc.paths))
      for (const [method, op] of Object.entries(item)) {
        if (method === 'get' || method === 'delete' || !SECRET_PATH.test(path)) continue;
        const key = `${method.toUpperCase()} ${path}`;
        if (!op['x-step-up'] && !(key in EXEMPT)) missing.push(key);
      }
    expect(missing).toEqual([]);
  });
});

describe('stepUpStartFor', () => {
  it('asks Polaris ID again, same origin only', () => {
    expect(stepUpStartFor({ amr: 'oidc' })).toBe('/auth/oidc/start?prompt=login&max_age=0');
    expect(stepUpStartFor({ amr: 'oidc' }, '/admin/x?a=1')).toBe(
      `/auth/oidc/start?prompt=login&max_age=0&next=${encodeURIComponent('/admin/x?a=1')}`,
    );
  });

  it('sends a break-glass session to the token page', () => {
    expect(stepUpStartFor({ amr: 'breakglass' }, '/admin')).toBe('/auth/breakglass?next=%2Fadmin');
    expect(stepUpStartFor({ amr: 'breakglass' })).toBe('/auth/breakglass');
  });

  it('drops a next that is not a same-origin path', () => {
    for (const bad of ['https://evil.test/', '//evil.test', '/\\evil.test', 'javascript:1'])
      expect(stepUpStartFor({ amr: 'oidc' }, bad), bad).toBe(
        '/auth/oidc/start?prompt=login&max_age=0',
      );
  });
});
