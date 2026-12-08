import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CUSTOMER_COPY } from '../src/shared/copy/scan-customer.ts';
import { type Api, recentAdminApi, uid } from './helpers/api.ts';
import {
  action,
  entries,
  guestTemplate,
  issue,
  type KioskOptions,
  makeAgreement,
  makeKiosk,
  pairedKiosk,
} from './helpers/kiosk.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';

test.describe.configure({ mode: 'serial' });

let api: Api;
let context: BrowserContext;
let page: Page;
let template: Awaited<ReturnType<typeof guestTemplate>>;
let orgId: string;
let kioskArgs: [Api, string, string[], KioskOptions?];

test.beforeAll(async () => {
  api = await recentAdminApi();
  orgId = readSeed().org.id;
  template = await guestTemplate(api, orgId);
  const terms = await makeAgreement(api, orgId, 'agreement');
  const waiver = await makeAgreement(api, orgId, 'waiver');
  kioskArgs = [
    api,
    orgId,
    [template.id],
    {
      entries: entries({ walkIn: true }),
      walkIn: {
        templateId: template.id,
        fields: [
          { key: 'firstName', required: true },
          { key: 'lastName', required: true },
          { key: 'email', required: true },
        ],
        agreementIds: [terms.id, waiver.id],
        emailHost: false,
        handoff: 'qr',
      },
    },
  ];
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

test('a walk-in gives details, accepts the terms, signs the waiver and is checked in', async () => {
  await action(page, 'walkIn').click();
  await page.getByLabel('First name').fill('Noor');
  await page.getByLabel('Last name').fill('Siddiqui');
  await page.getByLabel('Email').fill(`${uid('walkin')}@example.test`);
  await page.getByTestId('kiosk-walkin-next').click();

  // The agreement: read, then I agree.
  await expect(page.getByTestId('kiosk-walkin-text')).toBeVisible();
  await page.getByTestId('kiosk-walkin-agree').check();
  await page.getByTestId('kiosk-walkin-next').click();

  // The waiver: a typed name and a drawn signature.
  await expect(page.getByTestId('kiosk-walkin-text')).toBeVisible();
  await page.getByTestId('kiosk-walkin-typed').fill('Noor Siddiqui');
  const pad = page.getByTestId('kiosk-signature');
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  if (!box) throw new Error('the signature pad has no box');
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.7, { steps: 8 });
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.4, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId('kiosk-signature-clear')).toBeEnabled();
  await page.getByTestId('kiosk-walkin-next').click();

  // Review, then check in.
  await expect(page.getByTestId('kiosk-walkin-review')).toBeVisible();
  await page.getByTestId('kiosk-walkin-go').click();
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
  await expect(page.getByTestId('kiosk-handoff')).toBeVisible();
  await page.getByTestId('kiosk-done').click();
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
});

test('a guest code checks the guest in', async () => {
  const pass = await issue(api, orgId, template, {
    memberName: 'Tomas Reyes',
    memberId: uid('GUEST'),
  });
  const rotated = await api.send('POST', `/api/v1/passes/${pass.id}/guest-code`, {});
  await action(page, 'code').click();
  await page.getByTestId('kiosk-code').getByRole('textbox').fill(rotated.code);
  await page.getByTestId('kiosk-code-go').click();
  await page.getByTestId('kiosk-yes').click();
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
});

test('a wrong guest code is refused and says so', async () => {
  await action(page, 'code').click();
  await page.getByTestId('kiosk-code').getByRole('textbox').fill('CFHJKMPR');
  await page.getByTestId('kiosk-code-go').click();
  await expect(page.getByTestId('kiosk-code')).toContainText("That code didn't work");
});

test('a ticket (guest pass) read at the kiosk checks the guest in', async () => {
  const memberId = uid('TICKET').toUpperCase();
  await issue(api, orgId, template, { memberName: 'Ines Duarte', memberId });
  await hardwareCode(page, memberId);
  await expect(welcome(CUSTOMER_COPY.checkedIn)).toBeVisible();
});
