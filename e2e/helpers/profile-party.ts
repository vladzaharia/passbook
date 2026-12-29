import { type Browser, expect, type Page } from '@playwright/test';
import type { z } from 'zod';
import type {
  AdmissionPreview,
  GuestInvite,
  PartyOptionsSchema,
} from '../../src/shared/contracts/scan-parties.ts';
import { type Api, apiFrom, uid } from './api.ts';
import { type cloneEdited, issue } from './kiosk.ts';
import { polaris, signInLinkAs } from './polaris.ts';
import { staffScanner } from './profile-desk.ts';
import { TEST } from './wallets.ts';

export const admissions = '/api/v1/me/admission-preselections';

export async function participant(
  page: Page,
  admin: Api,
  orgId: string,
  template: Awaited<ReturnType<typeof cloneEdited>>,
) {
  const sub = uid('party');
  await polaris('account', {
    sub,
    email: `${sub}@example.test`,
    name: 'Test entrant',
    groups: ['passbook_console'],
  });
  await signInLinkAs(page, sub);
  await page.goto('/auth/oidc/start?next=%2Faccount');
  await page.waitForURL((url) => url.pathname === '/account');
  const api = await apiFrom(page.request);
  const { user } = await api.get<{ user: { id: string; primaryEmail: string } }>('/api/v1/session');
  const pass = await issue(
    admin,
    orgId,
    template,
    {
      holder: uid('Entrant'),
      memberId: uid('ENTRY').toUpperCase(),
    },
    user.primaryEmail,
    'test',
    null,
  );
  const { expectedOwnerGeneration: ownerGeneration } = await admin.send(
    'GET',
    `/api/v1/passes/${pass.id}/profile-policies`,
    undefined,
    TEST,
  );
  const path = `/api/v1/me/profile/passes/${pass.id}`;
  const expectedUserId = user.id;
  await api.send('POST', `${path}/test-enrollment`, { expectedUserId, optIn: true });
  await api.send('POST', `${path}/beneficiaries`, {
    mode: 'test',
    beneficiarySlot: 'self',
    expectedUserId,
    ownerGeneration,
  });
  return { api, passId: pass.id, ownerGeneration, expectedUserId };
}

async function approve(api: Api, selection: AdmissionPreview) {
  const { digest, entrants, included } = await api.send('POST', `${admissions}/preview`, selection);
  expect({ entrants, included }).toEqual(
    selection.role === 'guest' ? { entrants: 1, included: 0 } : { entrants: 3, included: 1 },
  );
  const { id } = await api.send('POST', admissions, { selection, digest });
  return id as string;
}

export async function selectParty(
  member: Awaited<ReturnType<typeof participant>>,
  guest: Awaited<ReturnType<typeof participant>>,
) {
  const choices = await member.api.get<z.infer<typeof PartyOptionsSchema>>(admissions);
  const choice = choices.find((row) => row.passId === member.passId);
  if (!choice) throw new Error('Missing Test admission');
  expect(choice).toMatchObject({ maxIncluded: 1, maxGuests: 2 });
  const { scopeId, scannerId, sessionId, operationKey } = choice;
  const desk = { scopeId, scannerId, sessionId, operationKey };
  const sponsor: GuestInvite = {
    ...desk,
    passId: member.passId,
    expectedUserId: member.expectedUserId,
  };
  const invite = await member.api.send('POST', `${admissions}/invite`, sponsor);
  expect(
    await member.api.send('POST', `${admissions}/guest-options`, { code: invite.code }),
  ).toEqual([]);
  const tickets = await guest.api.send('POST', `${admissions}/guest-options`, {
    code: invite.code,
  });
  expect(tickets).toMatchObject([{ ...desk, passId: guest.passId }]);
  const guestApproval = await approve(guest.api, {
    ...desk,
    role: 'guest',
    passId: guest.passId,
    expectedUserId: guest.expectedUserId,
    code: invite.code,
  });
  const status = await member.api.send('POST', `${admissions}/invite-status`, { id: invite.id });
  expect(status.status).toBe('approved');
  expect(status.approvalId === guestApproval).toBe(true);
  const approvalId = await approve(member.api, {
    ...sponsor,
    role: 'member',
    included: 1,
    guestApprovals: [guestApproval],
  });
  return { approvalId, guestApproval, idempotencyKey: operationKey };
}

export async function openDesk(admin: Api, browser: Browser, orgId: string, eventId: string) {
  const { staff, pin } = await admin.send(
    'POST',
    '/api/v1/scan-staff',
    {
      orgId,
      name: uid('Party desk'),
      role: 'desk',
      identify: true,
    },
    TEST,
  );
  const session = await admin.send(
    'POST',
    '/api/v1/scanning-sessions',
    {
      orgId,
      name: uid('Party session'),
      timeZone: 'UTC',
      accepts: { eventId },
      settings: { staffSignIn: true, flow: 'choose', reader: 'barcode' },
    },
    TEST,
  );
  return staffScanner(admin, browser, session.id, { name: staff.name, pin });
}
