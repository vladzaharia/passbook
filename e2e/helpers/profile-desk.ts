import { type Browser, expect, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { sharingPolicyFixture } from '../../src/worker/modules/passes/profile-policies-test-fixture.ts';
import { derivedHmacKey } from '../../src/worker/platform/crypto.ts';
import { toHex } from '../../src/worker/platform/ids.ts';
import { E2E_KEK_V1 } from '../../tools/lib/e2e-kek.ts';
import { type Api, BASE, GENERIC_BLUEPRINT, uid } from './api.ts';
import { linkBadge } from './badge-setup.ts';
import { deviceCall, signInAs, uuidv7 } from './bl20.ts';
import { signInHolder } from './holder.ts';
import { cloneEdited, issue } from './kiosk.ts';
import { pairScanner } from './pair.ts';
import { d1 } from './platform-root.ts';
import { localSql, TEST } from './wallets.ts';

export async function issueRequiredPass(admin: Api, holder: Api, orgId: string) {
  const { user } = await holder.get<{ user: { id: string; primaryEmail: string } }>(
    '/api/v1/session',
  );
  const recipient = uid('Staff review');
  const policy = {
    ...sharingPolicyFixture,
    policyId: uid('policy'),
    familyId: uid('family'),
    recipientId: uid('recipient'),
    recipient,
    deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: Date.now() + 86_400_000 },
  };
  await admin.send('POST', `/api/v1/templates/profile-policies?orgId=${orgId}`, policy, TEST);
  const template = await cloneEdited(
    admin,
    orgId,
    GENERIC_BLUEPRINT,
    uid('Attended day pass'),
    (manifest) => {
      manifest.scan = {
        ...manifest.scan,
        actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in' }],
        profileChecks: [
          { policyId: policy.policyId, policyVersion: 1, askAt: 'first_scan', required: true },
        ],
      } as typeof manifest.scan;
    },
    'test',
  );
  const pass = await issue(
    admin,
    orgId,
    template,
    { holder: uid('Private guest'), memberId: uid('GUEST').toUpperCase() },
    user.primaryEmail,
    'test',
    null,
  );
  const { expectedOwnerGeneration } = await admin.send(
    'GET',
    `/api/v1/passes/${pass.id}/profile-policies`,
    undefined,
    TEST,
  );
  const path = `/api/v1/me/profile/passes/${pass.id}`;
  await holder.send('POST', `${path}/test-enrollment`, { expectedUserId: user.id, optIn: true });
  await holder.send('POST', `${path}/beneficiaries`, {
    mode: 'test',
    beneficiarySlot: 'self',
    expectedUserId: user.id,
    ownerGeneration: expectedOwnerGeneration,
  });
  const { items } = await holder.get<{ items: { passId: string; requestId: string }[] }>(
    '/api/v1/me/profile/sharing',
  );
  const item = items.find((row) => row.passId === pass.id);
  if (!item) throw new Error('Missing required Test request');
  return { passId: pass.id, requestId: item.requestId, recipient, templateId: template.id };
}

/** Read the barcode that the local Test wallet actually renders. */
export async function testBarcode(admin: Api, passId: string) {
  const { downloadUrl } = await admin.send<{ downloadUrl: string }>(
    'POST',
    `/api/v1/passes/${passId}/rotate-link`,
    undefined,
    TEST,
  );
  const response = await admin.ctx.post(downloadUrl, { headers: { origin: BASE } });
  if (!response.ok()) throw new Error(`Test wallet unavailable (${response.status()})`);
  const raw = unzipSync(new Uint8Array(await response.body()))['pass.json'];
  if (!raw) throw new Error('Missing Test wallet pass');
  const message = JSON.parse(new TextDecoder().decode(raw)).barcodes?.[0]?.message;
  if (typeof message !== 'string' || !message) throw new Error('Missing Test barcode');
  return message;
}

export async function managerBadge(admin: Api, browser: Browser, orgId: string) {
  const badge = await linkBadge(admin, orgId, 'test', 'manager');
  const account = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    await signInHolder(await account.newPage(), badge.email);
  } finally {
    await account.close();
  }
  // The Test setup wizard deliberately discards PINs. Seed only the local fixture's
  // manager PIN. The real scanner still has to read the badge and verify the PIN.
  const pin = '482913';
  const key = await derivedHmacKey({ KEK_V1: E2E_KEK_V1 }, 'scan-pin');
  const fixture = new TextEncoder().encode(`badge:${badge.staffId}:${pin}`);
  const hash = toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, fixture)));
  if (![orgId, badge.staffId, badge.badgeId, hash].every((id) => /^[a-zA-Z0-9_-]+$/.test(id)))
    throw new Error('Invalid local fixture');
  localSql(`UPDATE scan_staff SET badge_pin_hash='${hash}', badge_pin_set_at=1, badge_pin_mac_version=1
    WHERE id='${badge.staffId}' AND org_id='${orgId}' AND role='manager'
      AND EXISTS (SELECT 1 FROM scan_staff_badges WHERE id='${badge.badgeId}'
        AND staff_id=scan_staff.id AND org_id=scan_staff.org_id AND mode='test')`);
  return {
    pin,
    code: await testBarcode(admin, badge.passId),
    staffId: badge.staffId,
    name: badge.staffName,
  };
}

export async function allowDesk(admin: Api, orgId: string, staffId: string, reset: boolean) {
  await admin.send(
    'PUT',
    `/api/v1/scan-staff/${staffId}/desk-permissions?orgId=${orgId}`,
    { mayOpen: true, mayReset: reset, maySkip: !reset, revision: 0 },
    TEST,
  );
}

export async function staffScanner(
  admin: Api,
  browser: Browser,
  sessionId: string,
  staff: { name: string; pin: string; code?: string },
) {
  const name = uid('Phone');
  const device = await admin.send(
    'POST',
    `/api/v1/scanning-sessions/${sessionId}/devices`,
    { name, surface: 'phone' },
    TEST,
  );
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await pairScanner(page, device.pairing.code);
    if (staff.code) {
      await expect
        .poll(() => page.evaluate(async () => (await fetch('/api/v1/scan/session')).status))
        .toBe(200);
      const challenge = await deviceCall<{ challenge: string; code: string }>(
        page,
        'POST',
        '/staff/badge',
        {
          read: { method: 'wedge', code: staff.code },
          requirePersonalPin: true,
        },
      );
      expect(challenge.status).toBe(401);
      expect(challenge.body.code).toBe('BADGE_PIN_REQUIRED');
      const signed = await deviceCall(page, 'POST', '/staff/badge/pin', {
        challenge: challenge.body.challenge,
        pin: staff.pin,
      });
      expect(signed.status).toBe(200);
      await page.reload();
    } else {
      await signInAs(page, staff);
    }
    await page.getByTestId('scan-start').click();
    return { context, page, name };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function claimNeutralCall(manager: Page, secrets: string[]) {
  const { status, body } = await deviceCall<{
    items: { id: string; version: number; needs: string }[];
  }>(manager, 'GET', '/help');
  expect(status).toBe(200);
  const request = body.items.find((row) => row.needs === 'manager');
  if (!request) throw new Error('Missing manager referral');
  const path = `/help/${request.id}`;
  const claimed = await deviceCall<{ version: number; state: string }>(
    manager,
    'POST',
    `${path}/claim`,
    { version: request.version },
  );
  expect(claimed.status).toBe(200);
  expect(claimed.body).toMatchObject({
    state: 'claimed',
    kind: 'help',
    topic: 'scanner_help',
    needs: 'manager',
    passId: null,
    requestHash: null,
    scanId: null,
    actionId: null,
    reasonCode: null,
  });
  expect(secrets.some((value) => JSON.stringify(claimed.body).includes(value))).toBe(false);
  const result = await deviceCall(manager, 'POST', `${path}/resolve`, {
    version: claimed.body.version,
    outcome: 'approved',
    idempotencyKey: uuidv7(),
  });
  expect(result.status).toBe(409);
  expect(result.body.code).toBe('HELP_STALE');
}

/** Inspect only the counts for the locally issued pass. A skip is not a disclosure. */
export function expectSingleSkip(passId: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(passId)) throw new Error('Invalid fixture pass');
  expect(
    d1(`SELECT
    (SELECT count(*) FROM scans WHERE pass_id='${passId}' AND mode='test' AND state='done') AS admissions,
    (SELECT count(*) FROM profile_check_exceptions WHERE pass_id='${passId}' AND mode='test' AND used_at IS NOT NULL) AS skips,
    (SELECT count(*) FROM profile_observations WHERE pass_id='${passId}' AND mode='test') AS observations`),
  ).toEqual([{ admissions: 1, skips: 1, observations: 0 }]);
}
