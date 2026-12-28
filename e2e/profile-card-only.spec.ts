import { randomBytes } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import type { CarrierStock } from '../src/shared/contracts/carriers.ts';
import type { PersonalProfile } from '../src/shared/contracts/person-profile.ts';
import type { CardOnlyNotice } from '../src/shared/contracts/scan-card-only.ts';
import { sharingPolicyFixture } from '../src/worker/modules/passes/profile-policies-test-fixture.ts';
import { type Api, apiFrom, GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { setBadgesEnabled } from './helpers/badge-setup.ts';
import { deviceCall, grantFeatures, uuidv7 } from './helpers/bl20.ts';
import { cloneEdited, issue } from './helpers/kiosk.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';
import { managerBadge, staffScanner } from './helpers/profile-desk.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const profile = '/api/v1/me/profile';
const desk = '/profile-desk';

async function issueCards(admin: Api, holder: Api, orgId: string) {
  const { user } = await holder.get<{ user: { id: string; primaryEmail: string } }>(
    '/api/v1/session',
  );
  const policy = {
    ...sharingPolicyFixture,
    policyId: uid('policy'),
    familyId: uid('family'),
    recipientId: uid('recipient'),
    cardOnly: { maxDurationSeconds: 600, notAfter: Date.now() + 86_400_000 },
  };
  await admin.send('POST', `/api/v1/templates/profile-policies?orgId=${orgId}`, policy, TEST);
  const template = await cloneEdited(
    admin,
    orgId,
    GENERIC_BLUEPRINT,
    uid('Card review'),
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
    { holder: uid('Test guest'), memberId: uid('GUEST').toUpperCase() },
    user.primaryEmail,
    'test',
    null,
  );
  const path = `/api/v1/passes/${pass.id}`;
  await admin.send('PUT', `${path}/channels`, { channels: { nfc: 'on' } }, TEST);
  const { expectedOwnerGeneration } = await admin.send(
    'GET',
    `${path}/profile-policies`,
    undefined,
    TEST,
  );
  const personal = `${profile}/passes/${pass.id}`;
  const expectedUserId = user.id;
  await holder.send('POST', `${personal}/test-enrollment`, { expectedUserId, optIn: true });
  await holder.send('POST', `${personal}/beneficiaries`, {
    mode: 'test',
    beneficiarySlot: 'self',
    expectedUserId,
    ownerGeneration: expectedOwnerGeneration,
  });
  const inventory = `/api/v1/nfc/orgs/${orgId}/carriers`;
  const { beneficiaries } = await admin.send<CarrierStock>(
    'GET',
    `${inventory}/stock/${pass.id}`,
    undefined,
    TEST,
  );
  const self = beneficiaries.find((row) => row.slot === 'self');
  if (!self) throw new Error('Missing Test beneficiary');
  const { relationshipId } = self;

  async function register() {
    const tag = `04${randomBytes(6).toString('hex')}`;
    const { carrierId, generation, hint } = await admin.send(
      'POST',
      inventory,
      {
        blank: { uid: tag },
        condition: 'verified_stock',
        lotId: uid('lot'),
      },
      TEST,
    );
    const { handoff } = await admin.send(
      'POST',
      `${inventory}/handoffs`,
      {
        carrierId,
        expectedGeneration: generation,
        passId: pass.id,
        relationshipId,
      },
      TEST,
    );
    await holder.send('POST', `${personal}/carriers`, { handoff, expectedUserId });
    return { tag, hint };
  }
  const first = await register();
  const second = await register();
  const { items } = await holder.get<{ items: { passId: string; requestId: string }[] }>(
    `${profile}/sharing`,
  );
  const request = items.find((row) => row.passId === pass.id);
  if (!request) throw new Error('Missing Test sharing request');
  const sharing = `${profile}/sharing/${request.requestId}`;
  const notice = await holder.get(sharing);
  await holder.send(
    'POST',
    sharing,
    {
      operation: 'decline',
      expectedRevision: notice.revision,
      noticeDigest: notice.noticeDigest,
    },
    { 'Idempotency-Key': uuidv7() },
  );
  return { first, second, sharing, passId: pass.id, templateId: template.id };
}

async function openReview(page: Page, holder: Api, passId: string, sharing: string) {
  const challenge = await deviceCall<{ locator: string; challengeId: string }>(
    page,
    'POST',
    `${desk}/challenge`,
    {
      selectedPassId: passId,
      actionId: 'check_in',
      admissionOperationKey: uuidv7(),
      idempotencyKey: uuidv7(),
    },
  );
  expect(challenge.status).toBe(200);
  const { locator, challengeId } = challenge.body;
  const preview = await holder.send('POST', `${sharing}/desk-preview`, { locator });
  expect(preview.challengeId === challengeId).toBe(true);
  await holder.send('POST', `${sharing}/desk-authorize`, {
    locator,
    challengeId,
    expectedRevision: preview.requestRevision,
    noticeDigest: preview.noticeDigest,
  });
  const result = await deviceCall<{
    caseId: string;
    presentationId: string;
    revision: number;
    choices: string[];
  }>(page, 'POST', `${desk}/open`, { challengeId, idempotencyKey: uuidv7() });
  expect(result.status).toBe(200);
  expect(result.body.choices).toEqual(['card']);
  const { caseId, presentationId, revision } = result.body;
  return { caseId, presentationId, expectedRevision: revision };
}

test('a manager can add volunteered Test details to one Basic card only', async ({
  browser,
  page,
}) => {
  const sub = uid('card-holder');
  await polaris('account', {
    sub,
    email: `${sub}@example.test`,
    name: 'Test beneficiary',
    groups: ['passbook_console'],
  });
  await signInLinkAs(page, sub);
  await page.goto('/auth/oidc/start?next=%2Faccount');
  await page.waitForURL((url) => url.pathname === '/account');
  const holder = await apiFrom(page.request);
  const { org } = readSeed();
  const admin = await recentAdminApi();
  try {
    await grantFeatures(admin, org.id, ['scanning.approvals']);
    await setBadgesEnabled(admin, org.id, true);
    const { first, second, sharing, passId, templateId } = await issueCards(admin, holder, org.id);
    const manager = await managerBadge(admin, browser, org.id);
    await admin.send(
      'PUT',
      `/api/v1/scan-staff/${manager.staffId}/desk-permissions?orgId=${org.id}`,
      {
        mayOpen: true,
        mayCard: true,
        mayReset: false,
        maySkip: false,
        revision: 0,
      },
      TEST,
    );
    const session = await admin.send(
      'POST',
      '/api/v1/scanning-sessions',
      {
        orgId: org.id,
        name: uid('Card desk'),
        timeZone: 'UTC',
        accepts: { templateIds: [templateId] },
        settings: { staffSignIn: true, lookup: true, flow: 'auto', reader: 'barcode' },
      },
      TEST,
    );
    const scanner = await staffScanner(admin, browser, session.id, manager);
    try {
      const screen = scanner.page;
      const before = await holder.get<PersonalProfile>(profile);
      const decision = await holder.get(sharing);
      expect(decision.state).toBe('declined');
      const scope = await openReview(screen, holder, passId, sharing);
      const input = (tag: string) => ({
        ...scope,
        evidence: { kind: 'basic', uid: tag },
        idempotencyKey: uuidv7(),
      });
      const card = `${desk}/card-only`;
      const target = input(first.tag);
      const notice = await deviceCall<CardOnlyNotice>(screen, 'POST', `${card}/preview`, target);
      expect(notice.status).toBe(200);
      expect(notice.body.existing).toBe(false);
      expect(notice.body.hint === first.hint).toBe(true);
      const other = input(second.tag);
      const check = await deviceCall<CardOnlyNotice>(screen, 'POST', `${card}/preview`, other);
      expect(check.status).toBe(200);
      expect(check.body.hint === second.hint).toBe(true);
      expect(check.body.existing).toBe(false);
      const display = await deviceCall(screen, 'POST', `${card}/view`, {
        ...other,
        presentation: check.body.presentation,
      });
      expect(display.status).toBe(409);
      const save = {
        ...target,
        presentation: notice.body.presentation,
        volunteered: true,
        values: { full_name: 'Sample A' },
      };
      const submit = (body: object) => deviceCall(screen, 'POST', `${card}/save`, body);
      expect((await submit({ ...save, evidence: other.evidence })).status).toBe(409);
      expect((await submit(save)).status).toBe(200);
      expect(
        (await submit({ ...save, ...other, presentation: check.body.presentation })).status,
      ).toBe(409);
      expect((await submit(save)).status).toBe(409);

      const after = await holder.get<PersonalProfile>(profile);
      expect(after.etag === before.etag).toBe(true);
      const current = await holder.get(sharing);
      expect(current.state).toBe('declined');
      expect(current.revision === decision.revision).toBe(true);
    } finally {
      await scanner.context.close();
    }
  } finally {
    await setBadgesEnabled(admin, org.id, false);
    await admin.dispose();
  }
});
