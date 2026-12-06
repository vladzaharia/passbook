import type { Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { type Api, BASE, createPass, uid } from './api.ts';
import { localSql } from './wallets.ts';

export type BadgeMode = 'live' | 'test';

export interface LinkedBadge {
  orgId: string;
  staffId: string;
  staffName: string;
  badgeId: string;
  passId: string;
  email: string;
  /** Shown once by the link; the only copy a test has. */
  setupCode: string;
  mode: BadgeMode;
}

/** The org's badge switch, through the settings API (a person with a recent sign-in). */
export async function setBadgesEnabled(admin: Api, orgId: string, enabled: boolean) {
  await admin.send('PUT', '/api/v1/settings', {
    scope: `org:${orgId}`,
    values: { 'scan.badges.enabled': enabled },
  });
}

/**
 * A holder's pass, a staff member and the link between them, as an admin does it: the pass is made
 * with the holder's address, then linked. `admin` must have a recent sign-in.
 */
export async function linkBadge(
  admin: Api,
  orgId: string,
  mode: BadgeMode = 'live',
  staffRole: 'door' | 'manager' = 'door',
  memberId?: string,
): Promise<LinkedBadge> {
  const email = `${uid('badge')}@example.test`;
  const pass = await createPass(admin, orgId, {
    holder: uid('Badge Holder'),
    email,
    mode,
    ...(memberId ? { memberId } : {}),
  });
  const staffName = uid('Badge Staff');
  const staff = await admin.send(
    'POST',
    '/api/v1/scan-staff',
    { orgId, name: staffName, role: staffRole },
    { 'x-passbook-mode': mode },
  );
  const link = await admin.send(
    'POST',
    `/api/v1/scan-staff/${staff.staff.id}/badges?orgId=${orgId}`,
    { passId: pass.id },
    { 'x-passbook-mode': mode },
  );
  return {
    orgId,
    staffId: staff.staff.id,
    staffName,
    badgeId: link.id,
    passId: pass.id,
    email,
    setupCode: link.setupCode,
    mode,
  };
}

/** A new code for a badge (the old one stops working). */
export async function newSetupCode(admin: Api, badge: LinkedBadge): Promise<string> {
  const res = await admin.send(
    'POST',
    `/api/v1/scan-staff/${badge.staffId}/badges/${badge.badgeId}/setup-code?orgId=${badge.orgId}`,
    undefined,
    { 'x-passbook-mode': badge.mode },
  );
  return res.setupCode;
}

/** Moves a badge's code expiry into the past: the server's clock is not ours to move, its row is. Local database only. */
export function expireSetupCode(badgeId: string): void {
  localSql(
    `UPDATE scan_staff_badges SET setup_issued_at = 1, setup_expires_at = 2 WHERE id = '${badgeId}'`,
  );
}

/** The holder's own view of the badge: what `GET /me/badges` says, as the signed-in page sees it. */
export async function myBadge(page: Page, badgeId: string) {
  const res = await page.request.get('/api/v1/me/badges');
  const body = (await res.json()) as {
    items: {
      badgeId: string;
      pinSet: boolean;
      active: boolean;
      mode?: string;
      onboarding?: { next: string };
    }[];
  };
  return body.items.find((b) => b.badgeId === badgeId);
}

export const setupPath = (badgeId: string) => `/account/badges/setup?badge=${badgeId}`;

/** Types a setup code into the code step's field. */
export async function typeCode(page: Page, code: string) {
  await page.getByLabel('Setup code').fill(code);
}

/** Fills both PIN fields and submits. */
export async function setPin(page: Page, pin: string) {
  await page.getByLabel('Badge PIN').fill(pin);
  await page.getByLabel('Again').fill(pin);
  await page.getByRole('button', { name: 'Set PIN' }).click();
}

/** The phone adds the badge pass to Wallet: a stub device registers on the pass's own web service. */
export async function addBadgeToWallet(admin: Api, badge: LinkedBadge): Promise<void> {
  // A linked badge pass has no standing link; rotating one is the admin's way to get it.
  const link = await admin.send<{ downloadUrl: string }>(
    'POST',
    `/api/v1/passes/${badge.passId}/rotate-link`,
    undefined,
    { 'x-passbook-mode': badge.mode },
  );
  // The link opens a confirm page; the pass itself is the POST, as the Add to Wallet button sends it.
  const res = await admin.ctx.post(link.downloadUrl, {
    headers: { origin: new URL(BASE).origin },
  });
  if (!res.ok()) throw new Error(`POST ${link.downloadUrl} -> ${res.status()}`);
  const files = unzipSync(new Uint8Array(await res.body()));
  const pass = JSON.parse(new TextDecoder().decode(files['pass.json'])) as {
    authenticationToken: string;
    serialNumber: string;
    passTypeIdentifier: string;
    webServiceURL: string;
  };
  const device = `stub-${uid('d')}`;
  const registered = await admin.ctx.post(
    `${pass.webServiceURL}/v1/devices/${device}/registrations/${pass.passTypeIdentifier}/${pass.serialNumber}`,
    {
      headers: { authorization: `ApplePass ${pass.authenticationToken}` },
      data: { pushToken: 'ab'.repeat(32) },
    },
  );
  if (registered.status() !== 201) throw new Error(`register -> ${registered.status()}`);
}
