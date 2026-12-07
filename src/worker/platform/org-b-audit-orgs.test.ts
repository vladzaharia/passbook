import { beforeAll, describe, expect, it } from 'vitest';
import {
  type AuditCase,
  type AuditWorld,
  asSso,
  auditWorld,
  expectRefusedInOrgB,
} from './org-b-audit-test-fixtures.ts';

// Layer 3 by route, orgs group: org A's sign-on session names org B (path or resource of B): 404 and no write.
let w: AuditWorld;
beforeAll(async () => {
  w = await auditWorld();
}, 60_000);

const ID = '019b76da-0000-7000-8000-000000000001';
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const cases = (): AuditCase[] => {
  const o = `/api/v1/orgs/${w.orgB}`;
  const { membershipId, invitationId, brandId } = w.b;
  const date = '2026-07-01';
  return [
    { method: 'GET', path: `${o}/billing` },
    { method: 'GET', path: `${o}/billing/addons` },
    { method: 'POST', path: `${o}/billing/close` },
    {
      method: 'POST',
      path: `${o}/billing/event-passes`,
      body: { size: 'S', templateIds: [ID], onSaleFrom: date, doorDays: [date] },
    },
    { method: 'GET', path: `${o}/billing/event-passes/${ID}` },
    { method: 'GET', path: `${o}/billing/overage-cap` },
    { method: 'PUT', path: `${o}/billing/overage-cap`, body: { capMinor: 100, alerts: true } },
    { method: 'POST', path: `${o}/billing/plan-change`, body: { plan: 'stub', interval: 'month' } },
    { method: 'GET', path: `${o}/billing/plan-change/preview?plan=stub&interval=month` },
    { method: 'POST', path: `${o}/billing/plan-change/undo` },
    { method: 'GET', path: `${o}/billing/projection` },
    { method: 'GET', path: `${o}/billing/purchases` },
    { method: 'POST', path: `${o}/billing/purchases`, body: { addonId: 'x', quantity: 1 } },
    { method: 'DELETE', path: `${o}/billing/purchases/${ID}` },
    { method: 'POST', path: `${o}/billing/purchases/preview`, body: { addonId: 'x', quantity: 1 } },
    { method: 'DELETE', path: `${o}/billing/scheduled-change` },
    { method: 'GET', path: `${o}/developer-invitations` },
    { method: 'POST', path: `${o}/developer-invitations`, body: { email: 'dev@example.com' } },
    { method: 'DELETE', path: `${o}/developer-invitations/${ID}` },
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
    { method: 'DELETE', path: `${o}/memberships/${membershipId}` },
    { method: 'PATCH', path: `${o}/memberships/${membershipId}`, body: { roles: ['read_only'] } },
    { method: 'GET', path: `${o}/plan` },
    { method: 'GET', path: `${o}/roles` },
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
    { method: 'POST', path: `${o}/wallet-accounts/google/${ID}/retire` },
    { method: 'POST', path: `${o}/wallet-accounts/google/managed`, body: { mode: 'live' } },
    { method: 'GET', path: `${o}/wallet-health` },
    { method: 'POST', path: `${o}/wallet-health/google/recheck` },
  ];
};

describe('org B audit: orgs routes', () => {
  it('refuses org B on every route and writes nothing', async () => {
    const failures: string[] = [];
    for (const c of cases()) {
      try {
        await expectRefusedInOrgB(w, c);
      } catch (error) {
        failures.push(`${c.method} ${c.path}: ${(error as Error).message.slice(0, 160)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('serves org A', async () => {
    const o = `/api/v1/orgs/${w.orgA}`;
    for (const path of [`${o}/memberships`, `${o}/roles`, `${o}/brands`, `${o}/entitlements`]) {
      expect((await asSso(w, { method: 'GET', path })).status, path).toBe(200);
    }
  });
});
