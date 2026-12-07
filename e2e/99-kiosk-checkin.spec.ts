import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CUSTOMER_COPY } from '../src/shared/copy/scan-customer.ts';
import { type Api, recentAdminApi, uid } from './helpers/api.ts';
import {
  action,
  issue,
  type KioskOptions,
  makeKiosk,
  memberTemplate,
  pairedKiosk,
} from './helpers/kiosk.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';

test.describe.configure({ mode: 'serial' });

let api: Api;
let context: BrowserContext;
let page: Page;
let template: Awaited<ReturnType<typeof memberTemplate>>;
let orgId: string;
let kioskArgs: [Api, string, string[], KioskOptions?];

test.beforeAll(async () => {
  api = await recentAdminApi();
  orgId = readSeed().org.id;
  template = await memberTemplate(api, orgId);
  kioskArgs = [api, orgId, [template.id], { direction: 'both' }];
});

test.afterAll(async () => {
  await api?.dispose();
});

// A paired kiosk is not reloaded: a reload asks GET /scan/session, which the kiosk gate refuses
// (backlog.md, "T10 e2e, product bug" line on KIOSK_NOT_ALLOWED). Each test pairs its own kiosk.
test.beforeEach(async ({ browser }) => {
  const kiosk = await makeKiosk(...kioskArgs);
  ({ context, page } = await pairedKiosk(browser, kiosk.code));
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
});

test.afterEach(async () => {
  await context?.close();
});

const welcome = (text: string) => page.getByTestId('kiosk-result').filter({ hasText: text });

test('a member pass read at the kiosk checks the member in without naming them', async () => {
  const memberId = uid('MEM').toUpperCase();
  await issue(api, orgId, template, { holder: 'Mira Okafor', memberId });
  await hardwareCode(page, memberId);
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
  await expect(page.getByTestId('kiosk-result')).not.toContainText('Mira');
});

test('find me by email lists one person and Yes checks them in', async () => {
  const email = `${uid('solo')}@example.test`;
  await issue(api, orgId, template, { holder: 'Lena Brandt', memberId: uid('SOLO'), email }, email);
  await action(page, 'findMe').click();
  await page.getByLabel('Email').fill(email);
  await page.getByTestId('kiosk-lookup-go').click();
  await expect(page.getByTestId('kiosk-chooser')).toBeVisible();
  await page.getByTestId('kiosk-yes').click();
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
});

test('find me with an unknown email says it could not find the person', async () => {
  await action(page, 'findMe').click();
  await page.getByLabel('Email').fill(`${uid('nobody')}@example.test`);
  await page.getByTestId('kiosk-lookup-go').click();
  await expect(page.getByTestId('kiosk-lookup')).toContainText("We couldn't find you");
});

test('a shared email lists everyone on it and a tap checks the chosen person in', async () => {
  const email = `${uid('family')}@example.test`;
  for (const holder of ['Ana Pereira', 'Bruno Pereira'])
    await issue(api, orgId, template, { holder, memberId: uid('GRP'), email }, email);
  await action(page, 'findMe').click();
  await page.getByLabel('Email').fill(email);
  await page.getByTestId('kiosk-lookup-go').click();
  await expect(page.getByTestId('kiosk-chooser')).toBeVisible();
  await expect(page.getByTestId('kiosk-row')).toHaveCount(2);
  await page.getByTestId('kiosk-row').first().click();
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
});

test('Leaving checks a person who is inside out', async () => {
  const email = `${uid('leaver')}@example.test`;
  const memberId = uid('OUT').toUpperCase();
  await issue(api, orgId, template, { holder: 'Omar Haddad', memberId, email }, email);
  await hardwareCode(page, memberId);
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
  await page.getByTestId('kiosk-done').click();
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
  await action(page, 'leaving').click();
  await page.getByLabel('Email').fill(email);
  await page.getByTestId('kiosk-lookup-go').click();
  await expect(page.getByTestId('kiosk-chooser')).toBeVisible();
  await page.getByTestId('kiosk-yes').click();
  await expect(welcome(CUSTOMER_COPY.checkedOut)).toBeVisible();
});
