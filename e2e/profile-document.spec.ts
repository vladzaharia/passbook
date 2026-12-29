import { expect, type Page, test } from '@playwright/test';
import bwipjs from 'bwip-js/node';
import type { CorrectionReceipt } from '../src/shared/contracts/person-corrections.ts';
import type { PersonalProfile } from '../src/shared/contracts/person-profile.ts';
import { installCamera, showBarcode } from './helpers/camera.ts';
import { passportFrame } from './helpers/passport-frame.ts';
import { signInLinkAs } from './helpers/polaris.ts';
import {
  button,
  exampleAccount,
  openCase,
  profile,
  review,
  selectEvidence,
  withReviewer,
} from './helpers/profile-review.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const dob = '2000-02-29';
const address = {
  line1: '1 EXAMPLE ROAD',
  city: 'TORONTO',
  region: 'ON',
  country: 'CA',
  postalCode: 'M1M 1M1',
};
async function licenceImage() {
  const block =
    'DLDAQTESTONLY459\nDCSHOLDER\nDACCASEY\nDADLEE\nDDEN\nDDFN\nDDGN\nDBD20240101\nDBB20000229\nDBA20310101\nDAJON\nDCGCAN\nDAG1 EXAMPLE ROAD\nDAITORONTO\nDAKM1M 1M1\nDAYBRO\r';
  const png = await bwipjs.toBuffer({
    bcid: 'pdf417',
    text: `@\n\x1e\rANSI 636012100001DL0031${String(block.length).padStart(4, '0')}${block}`,
    scale: 4,
    padding: 14,
    backgroundcolor: 'FFFFFF',
  });
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function requestReview(owner: Page, sub: string, passport: boolean) {
  await signInLinkAs(owner, sub);
  await owner.goto('/auth/oidc/start?next=%2Faccount');
  await owner.waitForURL((url) => url.pathname === '/account');
  await button(owner, 'Show personal details').click();
  await button(owner, 'Update from ID').click();
  const dialog = owner.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Full name', exact: true }).click();
  if (!passport) {
    await dialog.getByRole('checkbox', { name: 'Address', exact: true }).click();
    await dialog.getByLabel('Date of birth (optional)', { exact: true }).fill(dob);
  }
  const submitted = owner.waitForResponse(
    (r) => r.url().endsWith(`${profile}/corrections`) && r.request().method() === 'POST',
  );
  await button(owner, 'Request update').click();
  const response = await submitted;
  expect(response.ok()).toBe(true);
  const result: CorrectionReceipt = await response.json();
  expect(result.fields).toEqual(passport ? ['full_name'] : ['birth_date', 'full_name', 'address']);
  await expect(dialog.getByText(result.caseId, { exact: true })).toBeVisible();
  return result.caseId;
}

for (const source of ['passport', 'government_id'] as const) {
  const passport = source === 'passport';
  test(`a Canadian ${passport ? 'passport' : 'licence'} updates only the fields requested by the account`, async ({
    browser,
    page,
  }) => {
    await withReviewer(page, async () => {
      const subject = await exampleAccount('review-subject');
      const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        const owner = await other.newPage();
        const caseId = await requestReview(owner, subject.sub, passport);
        const images = passport
          ? [
              await passportFrame(page, 'CAN'),
              await passportFrame(page, 'TON', 'T0N'),
              await passportFrame(page, 'COD'),
            ]
          : [await licenceImage()];
        await installCamera(page, images);
        await openCase(page, subject.id, 'Update from ID');
        await button(page, 'Open ID scanner').click();
        await page.waitForURL((url) => url.pathname === '/scan' && url.hash === '#identity-review');
        await expect(page.getByText(caseId, { exact: true })).toBeVisible();
        const documents: string[] = [];
        page.on('request', (req) => {
          if (new URL(req.url()).protocol === 'data:') return;
          if (
            /X12345678|TESTONLY459|DAQTESTONLY|P<(?:CAN|TON|COD)|M1M 1M1.*DAYBRO|data:image/.test(
              req.url() + (req.postData() ?? ''),
            )
          )
            documents.push(req.method());
        });
        await selectEvidence(page, passport ? 'Passport' : 'Government ID');
        if (passport) {
          await showBarcode(page, 1);
          await button(page, 'Check passport with consent').click();
          await button(page, 'Check passport lines').click();
          await expect(
            page.getByText('Couldn’t read the document. Try again or enter it manually.', {
              exact: true,
            }),
          ).toBeVisible();
          await button(page, 'Enter manually').click();
          const details = page.getByRole('button', { name: /Document fields/ });
          await expect(details).toHaveCount(0);
          await showBarcode(page, 2);
          await button(page, 'Check passport with consent').click();
          await button(page, 'Check passport lines').click();
          await details.click();
          await expect(page.getByText('COD', { exact: true })).toHaveCount(2);
          await expect(button(page, 'Approve')).toBeDisabled();
          await button(page, 'Clear scan').click();
          await expect(details).toHaveCount(0);
          await expect(page.getByText('COD', { exact: true })).toHaveCount(0);
        }
        await showBarcode(page, 0);
        await button(
          page,
          passport ? 'Check passport with consent' : 'Scan US or Canadian ID with consent',
        ).click();
        await button(page, passport ? 'Check passport lines' : 'Read barcode').click();
        const name = passport ? 'TEST PERSON ALPHA BETA SAMPLE EXAMPLE' : 'CASEY LEE HOLDER';
        const fullName = page.getByLabel('Full name', { exact: true });
        await expect(fullName).toHaveValue(name);
        const viewport = page.viewportSize();
        if (viewport && passport) {
          await page.setViewportSize({ width: 320, height: 568 });
          await expect
            .poll(() =>
              fullName.evaluate(
                (field) =>
                  field.scrollHeight <= field.clientHeight + 1 &&
                  field.scrollWidth <= field.clientWidth + 1,
              ),
            )
            .toBe(true);
          await page.setViewportSize(viewport);
        }
        const details = page.getByRole('button', { name: /Document fields/ });
        const number = page.getByText(passport ? 'X12345678' : 'TESTONLY459', { exact: true });
        await expect(number).toHaveCount(0);
        await details.click();
        await expect(number).toBeVisible();
        await details.click();
        await expect(number).toHaveCount(0);
        if (passport) {
          await expect(page.getByLabel('Birth date', { exact: true })).toHaveCount(0);
          await expect(page.getByLabel('Street address', { exact: true })).toHaveCount(0);
        } else {
          await expect(page.getByLabel('Scanned birth date', { exact: true })).toHaveValue(dob);
          await expect(page.getByLabel('City', { exact: true })).toHaveValue(address.city);
          await expect(page.getByLabel('Country code', { exact: true })).toHaveValue('CA');
        }
        await page
          .getByLabel(passport ? 'Passport expiry' : 'Evidence valid until (UTC)')
          .fill('2031-01-01');
        await page.getByText('I matched the holder to this account', { exact: true }).click();
        await page
          .getByText(
            passport
              ? 'I checked every detail with the holder, including printed accents and punctuation'
              : 'I checked these details with the holder and the original',
            { exact: true },
          )
          .click();
        const ready = button(page, 'Approve');
        await expect(ready).toBeEnabled();
        const before = await subject.account.get<PersonalProfile>(profile);
        expect(before.fields.fullName).toBeNull();
        const applying = page.waitForResponse((r) =>
          r.url().endsWith(`${review}/${caseId}/review`),
        );
        await ready.click();
        const applied = await applying;
        expect(applied.status()).toBe(200);
        expect(applied.request().postDataJSON()).toEqual({
          decision: 'approve',
          expectedUserId: subject.id,
          expectedRevision: 0,
          observedFullName: name,
          ...(passport ? {} : { observedDate: dob, observedAddress: address }),
          source,
          evidenceExpiresAt: Date.parse('2031-01-01'),
          originalReviewed: true,
          holderMatched: true,
        });
        await expect(page.getByText('Correction approved', { exact: true })).toBeVisible();
        await expect(details).toHaveCount(0);
        const after = await subject.account.get<PersonalProfile>(profile);
        expect(after.fields).toMatchObject({
          fullName: name,
          birthDate: passport ? null : dob,
          address: passport ? null : address,
          mailingAddress: null,
          preferredName: null,
        });
        expect(after.verification.birthDateLocked).toBe(!passport);
        expect(documents).toEqual([]);
        expect(
          await page.evaluate(() =>
            /TESTONLY459|X12345678|P<(?:CAN|TON|COD)|CASEY LEE HOLDER/.test(
              JSON.stringify([localStorage, sessionStorage]),
            ),
          ),
        ).toBe(false);
        await owner.bringToFront();
        await owner.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(owner.getByText(name, { exact: true })).toBeVisible();
      } finally {
        await other.close();
        await subject.account.dispose();
      }
    });
  });
}
