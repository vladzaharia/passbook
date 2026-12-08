import type { AuditCase, AuditWorld, OrgRows } from './org-b-audit-test-fixtures.ts';

const ID = '019b76da-0000-7000-8000-000000000001';
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Every orgs route, for `org` and the rows of `r`; `ids` names the org of the path and the rows. */
export const orgsRows = (w: AuditWorld, org: string, r: OrgRows): AuditCase[] => {
  const o = `/api/v1/orgs/${org}`;
  const { membershipId, invitationId, brandId, devInvitationId, credentialId } = r;
  const date = '2026-07-01';
  return [
    { method: 'GET', path: `${o}/billing` },
    { method: 'GET', path: `${o}/billing/addons` },
    {
      method: 'POST',
      path: `${o}/billing/event-passes`,
      body: { size: 'S', templateIds: [ID], onSaleFrom: date, doorDays: [date] },
    },
    {
      method: 'GET',
      path: `${o}/billing/event-passes/${ID}`,
      ownRowMissing: 'EVENT_PASS_NOT_FOUND',
    },
    { method: 'GET', path: `${o}/billing/overage-cap` },
    { method: 'PUT', path: `${o}/billing/overage-cap`, body: { capMinor: 100, alerts: true } },
    {
      method: 'POST',
      path: `${o}/billing/plan-change`,
      body: { plan: 'stub', interval: 'month' },
    },
    {
      method: 'GET',
      path: `${o}/billing/plan-change/preview?plan=stub&interval=month`,
    },
    { method: 'POST', path: `${o}/billing/plan-change/undo` },
    { method: 'GET', path: `${o}/billing/projection` },
    { method: 'GET', path: `${o}/billing/purchases` },
    { method: 'POST', path: `${o}/billing/purchases`, body: { addonId: 'x', quantity: 1 } },
    { method: 'DELETE', path: `${o}/billing/purchases/${ID}`, ownRowMissing: 'PURCHASE_NOT_FOUND' },
    {
      method: 'POST',
      path: `${o}/billing/purchases/preview`,
      body: { addonId: 'x', quantity: 1 },
      ownRowMissing: 'ADDON_NOT_FOUND',
    },
    { method: 'DELETE', path: `${o}/billing/scheduled-change` },
    { method: 'GET', path: `${o}/developer-invitations` },
    { method: 'POST', path: `${o}/developer-invitations`, body: { email: 'dev@example.com' } },
    { method: 'DELETE', path: `${o}/developer-invitations/${devInvitationId}` },
    { method: 'GET', path: `${o}/developers` },
    { method: 'DELETE', path: `${o}/developers/${w.userId}` },
    { method: 'GET', path: `${o}/entitlements` },
    { method: 'GET', path: `${o}/invitations` },
    {
      method: 'POST',
      path: `${o}/invitations`,
      body: { email: 'new@example.com', roles: ['read_only'] },
    },
    { method: 'DELETE', path: `${o}/invitations/${invitationId}` },
    { method: 'POST', path: `${o}/invitations/${invitationId}/resend` },
    { method: 'GET', path: `${o}/memberships` },
    { method: 'PATCH', path: `${o}/memberships/${membershipId}`, body: { roles: ['read_only'] } },
    { method: 'DELETE', path: `${o}/memberships/${membershipId}` },
    { method: 'GET', path: `${o}/plan` },
    { method: 'GET', path: `${o}/roles` },
    { method: 'POST', path: `${o}/scim-token` },
    { method: 'DELETE', path: `${o}/scim-token` },
    { method: 'GET', path: `${o}/sso`, scopeRefused: true },
    {
      method: 'PUT',
      path: `${o}/sso`,
      body: { issuer: 'https://idp.example.com', clientId: 'c', domains: ['example.com'] },
      scopeRefused: true,
    },
    { method: 'POST', path: `${o}/sso/check`, scopeRefused: true },
    { method: 'POST', path: `${o}/sso/test`, scopeRefused: true },
    { method: 'GET', path: `${o}/usage` },
    { method: 'GET', path: `${o}/usage/daily?meter=passes_issued` },
    { method: 'POST', path: `${o}/brand-assets`, body: { slot: 'logo', png } },
    { method: 'GET', path: `${o}/brands` },
    { method: 'POST', path: `${o}/brands`, body: { name: 'New' } },
    { method: 'DELETE', path: `${o}/brands/${brandId}` },
    { method: 'GET', path: `${o}/brands/${brandId}` },
    { method: 'PATCH', path: `${o}/brands/${brandId}`, body: { name: 'X', expectedRevision: 1 } },
    { method: 'DELETE', path: `${o}/brands/${brandId}/branding/logo` },
    { method: 'PUT', path: `${o}/brands/${brandId}/branding/logo`, body: { x3: png } },
    { method: 'GET', path: `${o}/brands/${brandId}/branding/logo/x3` },
    { method: 'POST', path: `${o}/identities/apple`, body: {} },
    { method: 'GET', path: `${o}/pass-setup` },
    { method: 'GET', path: `${o}/print-designs/calibration.pdf` },
    {
      method: 'POST',
      path: `${o}/wallet-accounts/google/${credentialId}/retire`,
    },
    { method: 'POST', path: `${o}/wallet-accounts/google/managed`, body: { mode: 'live' } },
    { method: 'GET', path: `${o}/wallet-health` },
    { method: 'POST', path: `${o}/wallet-health/google/recheck` },
    { method: 'GET', path: `${o}/quad-codes/reset` },
    { method: 'POST', path: `${o}/quad-codes/reset` },
    { method: 'GET', path: `${o}/notices` },
    {
      method: 'PUT',
      path: `${o}/notices/${ID}/dismissal`,
      body: { updateId: ID },
      ownRowMissing: 'NOTICE_NOT_FOUND',
    },
    // Last: closing the org makes every billing row after it answer ORG_NOT_FOUND.
    { method: 'POST', path: `${o}/billing/close` },
  ];
};
