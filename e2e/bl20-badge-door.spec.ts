import { type BrowserContext, expect, test } from '@playwright/test';
import { type Api, createPass, recentAdminApi, uid } from './helpers/api.ts';
import { setBadgesEnabled } from './helpers/badge-setup.ts';
import {
  deviceCall,
  doorTemplate,
  grantFeatures,
  makeSession,
  makeStaffMember,
  onboardedBadge,
  pairedHandheld,
  scanCodeOf,
  signInAs,
  uuidv7,
} from './helpers/bl20.ts';
import { readSeed } from './helpers/seed.ts';
import { localSql } from './helpers/wallets.ts';

test.describe.configure({ mode: 'serial' });

const BADGE_PIN = '482916';

let api: Api;
let orgId: string;
let sessionId: string;
let door: Awaited<ReturnType<typeof makeStaffMember>>;
let target: { id: string; code: string };
let badge: Awaited<ReturnType<typeof onboardedBadge>>;
const contexts: BrowserContext[] = [];

const read = (code: string) => ({ read: { code, method: 'wedge' } });

test.beforeAll(async ({ browser }) => {
  api = await recentAdminApi();
  orgId = readSeed().org.id;
  await setBadgesEnabled(api, orgId, true);
  // A static badge alone signs in; the approval level stays at its default, so a PIN is asked there.
  await api.send('PUT', '/api/v1/settings', {
    scope: `org:${orgId}`,
    values: { 'scan.levels.signIn': 'low' },
  });
  await grantFeatures(api, orgId, ['scanning.approvals']);
  const template = await doorTemplate(api, orgId);
  const pass = await createPass(api, orgId, {
    templateId: template.id,
    release: template.release,
    holder: uid('BL20 Holder'),
    input: { tier: 'Silver' },
  });
  target = { id: pass.id, code: await scanCodeOf(api, pass.id) };
  sessionId = (await makeSession(api, orgId, [template.id])).id;
  door = await makeStaffMember(api, orgId, 'door');
  badge = await onboardedBadge(api, browser, orgId, BADGE_PIN);
});

test.afterAll(async () => {
  for (const context of contexts) await context.close();
  await api?.send('PUT', '/api/v1/settings', {
    scope: `org:${orgId}`,
    values: { 'scan.levels.signIn': null },
  });
  await setBadgesEnabled(api, orgId, false).catch(() => undefined);
  await api?.dispose();
});

test('a manager signs in on a handheld with the badge alone', async ({ browser }) => {
  const { context, page } = await pairedHandheld(api, browser, sessionId);
  contexts.push(context);
  const signedIn = await deviceCall<{ staff?: { name: string; assurance?: { via: unknown } } }>(
    page,
    'POST',
    '/staff/badge',
    read(badge.code),
  );
  expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200);
  const session = await deviceCall<{ staff?: { assurance?: { via: unknown; level: string } } }>(
    page,
    'GET',
    '/session',
  );
  expect(session.body.staff?.assurance).toMatchObject({
    via: { factor: 'static', pin: null },
    level: 'low',
  });
});

test('a manager approves a door override with the badge and PIN, and the grant works once', async ({
  browser,
}) => {
  const { context, page } = await pairedHandheld(api, browser, sessionId);
  contexts.push(context);
  await signInAs(page, door);
  const act = {
    idempotencyKey: uuidv7(),
    input: { code: target.code, method: 'wedge' },
    clientTs: 0,
    actionId: 'tier',
    value: 'Gold',
  };
  const refused = await deviceCall<{ kind?: string; reason?: string }>(
    page,
    'POST',
    '/actions',
    act,
  );
  expect(refused.body, JSON.stringify(refused.body)).toMatchObject({
    kind: 'heads_up',
    reason: 'needs_approval',
  });

  const opened = await deviceCall<{ challenge: string }>(page, 'POST', '/approvals/override', {
    kind: 'act',
    request: act,
  });
  expect(opened.status, JSON.stringify(opened.body)).toBe(200);
  const needPin = await deviceCall<{ code?: string; challenge: string }>(
    page,
    'POST',
    `/approvals/override/${opened.body.challenge}`,
    { read: { code: badge.code, method: 'wedge' } },
  );
  expect(needPin.status).toBe(401);
  expect(needPin.body.code).toBe('BADGE_PIN_REQUIRED');
  const granted = await deviceCall<{ overrideId: string }>(
    page,
    'POST',
    `/approvals/override/${opened.body.challenge}`,
    { challenge: needPin.body.challenge, pin: BADGE_PIN },
  );
  expect(granted.status, JSON.stringify(granted.body)).toBe(200);

  const approval = { overrideId: granted.body.overrideId };
  const first = await deviceCall(page, 'POST', '/actions', {
    ...act,
    idempotencyKey: uuidv7(),
    approval,
  });
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const second = await deviceCall<{ code?: string }>(page, 'POST', '/actions', {
    ...act,
    idempotencyKey: uuidv7(),
    approval,
  });
  expect(second.status).toBe(409);
  expect(second.body.code).toBe('APPROVAL_GRANT_INVALID');
});

test('a step-up lapses when idle and a fresh one is needed', async ({ browser }) => {
  const { context, page } = await pairedHandheld(api, browser, sessionId);
  contexts.push(context);
  const signedIn = await deviceCall(page, 'POST', '/staff/badge', read(badge.code));
  expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200);
  const assurance = async () =>
    (await deviceCall<{ staff?: { assurance?: { stepLevel?: string } } }>(page, 'GET', '/session'))
      .body.staff?.assurance;

  expect((await assurance())?.stepLevel).toBeUndefined();
  const up = await deviceCall(page, 'POST', '/staff/step-up', { pin: BADGE_PIN });
  expect(up.status, JSON.stringify(up.body)).toBe(200);
  expect((await assurance())?.stepLevel).toBe('high');

  localSql(`UPDATE scanners SET staff_step_seen_at = 1 WHERE staff_id = '${badge.staffId}'`);
  expect((await assurance())?.stepLevel).toBeUndefined();

  const again = await deviceCall(page, 'POST', '/staff/step-up', { pin: BADGE_PIN });
  expect(again.status, JSON.stringify(again.body)).toBe(200);
  expect((await assurance())?.stepLevel).toBe('high');
});
