import { expect, type Page, test } from '@playwright/test';
import bwipjs from 'bwip-js/node';
import type { CorrectionReceipt } from '../src/shared/contracts/person-corrections.ts';
import type { PersonalProfile } from '../src/shared/contracts/person-profile.ts';
import { type Api, BASE, recentAdminApi, uid } from './helpers/api.ts';
import { dismissTour } from './helpers/auth.ts';
import { installCamera, showBarcode } from './helpers/camera.ts';
import { passportFrame } from './helpers/passport-frame.ts';
import { apiSignedInAs, polaris, signInLinkAs } from './helpers/polaris.ts';

test.use({ trace: 'off', screenshot: 'off' });

const profile = '/api/v1/me/profile';
const review = '/api/v1/users/profile-corrections';
const members = '/api/v1/platform/idp/groups/platform_admin/members';
const observed = '2000-02-29';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const key = () => ({ 'Idempotency-Key': uid('test-correction') });

async function exampleAccount(label: string) {
  const sub = uid(label);
  await polaris('account', {
    sub,
    name: 'Test person',
    email: `${sub}@example.test`,
    groups:
      label === 'test-reviewer'
        ? ['passbook_console', 'passbook_platform_admins']
        : ['passbook_console'],
  });
  const account = await apiSignedInAs(sub, '/account');
  const {
    user: { id },
  } = await account.get<{ user: { id: string } }>('/api/v1/session');
  return { sub, account, id };
}
async function propose(owner: Api, proposed: string) {
  const initial = await owner.get<PersonalProfile>(profile);
  const updated = await owner.send<{ etag: string }>(
    'PATCH',
    profile,
    { birthDate: '2000-03-01' },
    { ...key(), 'If-Match': initial.etag },
  );
  const result = await owner.send<CorrectionReceipt>(
    'POST',
    `${profile}/corrections`,
    { birthDate: proposed },
    { ...key(), 'If-Match': updated.etag },
  );
  expect(result.state).toBe('pending');
  return result.caseId;
}

async function testPixels() {
  const digits = (value: number) => String(value).padStart(4, '0');
  const dl =
    'DLDAQSYNTHETIC\nDCSHOLDER\nDACUSER\nDADNONE\nDBD01012020\nDBB02292000\nDBA01012030\nDAJNE\nDCGUSA\r';
  const zn = 'ZNZNAUNAVL\r';
  const text = `@\n\x1e\rANSI 636054110102DL0041${digits(dl.length)}ZN${digits(41 + dl.length)}${digits(zn.length)}${dl}${zn}`;
  return Promise.all(
    [text.slice(0, -1), text.replace('636054', '000000'), text].map(async (value) => {
      const png = await bwipjs.toBuffer({
        bcid: 'pdf417',
        text: value,
        scale: 4,
        padding: 14,
        backgroundcolor: 'FFFFFF',
      });
      return `data:image/png;base64,${png.toString('base64')}`;
    }),
  );
}
async function openCase(page: Page, id: string) {
  await page.goto(`/admin/users/${id}`);
  const heading = page.getByText('Identity review', { exact: true });
  await expect(heading).toBeVisible();
  await heading.locator('..').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('Birth date correction', { exact: true })).toBeVisible();
}
async function selectEvidence(page: Page, name: string) {
  await page.getByRole('combobox', { name: 'Evidence', exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
async function accept(page: Page, source: string, userId: string, caseId: string) {
  await page.getByLabel('Evidence valid until (UTC)', { exact: true }).fill('2030-01-01');
  const approve = button(page, 'Approve');
  await expect(approve).toBeDisabled();
  await page.getByText('I matched the holder to this account', { exact: true }).click();
  await expect(approve).toBeDisabled();
  await page.getByText('I checked the original and its printed date', { exact: true }).click();
  const result = page.waitForResponse((r) => r.url().endsWith(`${review}/${caseId}/review`));
  await approve.click();
  const response = await result;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON()).toEqual({
    decision: 'approve',
    expectedUserId: userId,
    expectedRevision: 1,
    observedDate: observed,
    source,
    originalReviewed: true,
    holderMatched: true,
    evidenceExpiresAt: Date.parse('2030-01-01T00:00:00Z'),
  });
  await expect(page.getByText('Correction approved', { exact: true })).toBeVisible();
}

test('only an assigned reviewer can apply a correction after checking the holder and original', async ({
  page,
}) => {
  if (new URL(BASE).hostname !== 'localhost') throw new Error('Use the isolated local E2E stack.');
  const director = await recentAdminApi();
  const reviewer = await exampleAccount('test-reviewer');
  await reviewer.account.dispose();
  const subject = await exampleAccount('test-subject');
  let granted = false;
  let designated = false;
  try {
    const caseId = await propose(subject.account, observed);
    const admin = await director.send<{ platformAdmin: boolean; group: string }>(
      'POST',
      members,
      { userId: reviewer.id },
      key(),
    );
    granted = admin.platformAdmin;
    expect(granted).toBe(true);
    expect(admin.group).toBe('external');
    const assignment = await director.send<{ active: boolean }>('POST', `${review}/reviewers`, {
      userId: reviewer.id,
      action: 'designate',
    });
    designated = assignment.active;
    expect(designated).toBe(true);
    await signInLinkAs(page, reviewer.sub);
    await page.goto('/auth/oidc/start?next=%2Fadmin');
    await page.waitForURL((url) => url.pathname.startsWith('/admin'));
    await dismissTour(page);
    const active = await (await page.request.get('/api/v1/session')).json();
    expect(active.user.id === reviewer.id).toBe(true);
    expect(active.roles).toContain('admin');
    const access = await page.request.get(`${review}/subject/${subject.id}`);
    expect(access.status()).toBe(200);
    const rawCase = await access.json();
    expect(
      (await subject.account.get<{ request: CorrectionReceipt }>(`${profile}/corrections`)).request
        .state,
    ).toBe('pending');
    expect(rawCase.request?.caseId === caseId).toBe(true);
    await installCamera(page, [...(await testPixels()), await passportFrame(page)]);
    await openCase(page, subject.id);
    await expect(page.getByText(caseId, { exact: true })).toBeVisible();
    await expect(button(page, 'Open ID scanner')).toBeVisible();
    await page.addInitScript(() => {
      if (location.pathname !== '/scan' || location.hash !== '#identity-review') return;
      const probe = { writes: 0 };
      Object.assign(window, { reviewProbe: probe });
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (names, mode, options) {
        if (mode === 'readwrite') probe.writes++;
        return transaction.call(this, names, mode, options);
      };
    });
    await button(page, 'Open ID scanner').click();
    await page.waitForURL((url) => url.pathname === '/scan' && url.hash === '#identity-review');
    await expect(page.getByText(caseId, { exact: true })).toBeVisible();
    const calls: string[] = [];
    const artifacts: string[] = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.pathname.startsWith('/api/')) calls.push(url.pathname);
      if (
        /DAQSYNTHETIC|DCSHOLDER|636054110102|data:image|P<USA|X12345678/.test(
          req.url() + (req.postData() ?? ''),
        ) &&
        url.protocol !== 'data:'
      )
        artifacts.push(url.pathname);
    });
    await selectEvidence(page, 'Passport');
    await showBarcode(page, 3);
    await page.getByLabel('Birth date', { exact: true }).fill('2000-02-28');
    await expect(button(page, 'Check US passport with consent')).toBeVisible();
    await button(page, 'Check US passport with consent').click();
    await button(page, 'Check passport lines').click();
    await expect(
      page.getByText('The camera could not confirm the date.', { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { cameraTest: { track: MediaStreamTrack } }).cameraTest.track
            .readyState,
      ),
    ).toBe('ended');
    await button(page, 'Enter manually').click();
    await expect(page.getByLabel('Birth date', { exact: true })).toHaveValue('2000-02-28');
    await page.getByLabel('Birth date', { exact: true }).fill(observed);
    await button(page, 'Check US passport with consent').click();
    await button(page, 'Check passport lines').click();
    await expect(page.getByLabel('Matched printed birth date')).toHaveValue(observed);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { cameraTest: { track: MediaStreamTrack } }).cameraTest.track
            .readyState,
      ),
    ).toBe('ended');
    await expect(button(page, 'Approve')).toBeDisabled();
    await selectEvidence(page, 'Government ID');
    for (const index of [0, 1, 2]) {
      await showBarcode(page, index);
      await button(page, 'Scan Nebraska ID with consent').click();
      await button(page, 'Read date').click();
      if (index < 2) {
        await expect(
          page.getByText('The camera could not confirm the date.', { exact: true }),
        ).toBeVisible();
        await button(page, 'Enter manually').click();
        await expect(page.getByLabel('Birth date', { exact: true })).toHaveValue('');
      } else await expect(page.getByLabel('Scanned birth date')).toHaveValue(observed);
      await expect(button(page, 'Approve')).toBeDisabled();
    }
    expect((await subject.account.get<PersonalProfile>(profile)).fields.birthDate).toBe(
      '2000-03-01',
    );
    await accept(page, 'government_id', subject.id, caseId);
    expect(await subject.account.get<PersonalProfile>(profile)).toMatchObject({
      fields: { birthDate: observed },
      verification: { birthDateSource: 'verified', birthDateLocked: true },
    });
    expect(artifacts).toEqual([]);
    expect(calls.filter((p) => p !== '/api/v1/session' && !p.startsWith(`${review}/`))).toEqual([]);
    expect(
      await page.evaluate(() => ({
        writes: (window as unknown as { reviewProbe: { writes: number } }).reviewProbe.writes,
        ref: sessionStorage.getItem('passbook.review'),
        offline: /DAQSYNTHETIC|DCSHOLDER|636054110102|P<USA|X12345678/.test(
          JSON.stringify([localStorage, sessionStorage]),
        ),
        stopped: (window as unknown as { cameraTest: { track: MediaStreamTrack } }).cameraTest.track
          .readyState,
      })),
    ).toEqual({ writes: 0, ref: null, offline: false, stopped: 'ended' });
    await page.reload();
    await expect(page.getByText('Open the case again from Users.')).toBeVisible();

    const passport = await exampleAccount('passport-subject');
    try {
      const passportCase = await propose(passport.account, observed);
      await openCase(page, passport.id);
      await button(page, 'Open ID scanner').click();
      await page.waitForURL((url) => url.pathname === '/scan' && url.hash === '#identity-review');
      await expect(page.getByText(passportCase, { exact: true })).toBeVisible();
      await expect(page.getByText(caseId, { exact: true })).toHaveCount(0);
      await selectEvidence(page, 'Passport');
      await showBarcode(page, 3);
      await page.getByLabel('Birth date', { exact: true }).fill(observed);
      await button(page, 'Check US passport with consent').click();
      await button(page, 'Check passport lines').click();
      await expect(page.getByLabel('Matched printed birth date')).toHaveValue(observed);
      await accept(page, 'passport', passport.id, passportCase);
      expect(await passport.account.get<PersonalProfile>(profile)).toMatchObject({
        fields: { birthDate: observed },
        verification: { birthDateSource: 'verified', birthDateLocked: true },
      });
      expect(artifacts).toEqual([]);
    } finally {
      await passport.account.dispose();
    }

    const alternate = await exampleAccount('manual-subject');
    try {
      const manualCase = await propose(alternate.account, observed);
      await openCase(page, alternate.id);
      await selectEvidence(page, 'Attended review');
      await page.getByLabel('Birth date', { exact: true }).fill(observed);
      await accept(page, 'attended_review', alternate.id, manualCase);
      expect(await alternate.account.get<PersonalProfile>(profile)).toMatchObject({
        fields: { birthDate: observed },
        verification: { birthDateSource: 'verified', birthDateLocked: true },
      });
    } finally {
      await alternate.account.dispose();
    }
  } finally {
    await subject.account.dispose();
    try {
      if (designated)
        await director.send('POST', `${review}/reviewers`, {
          userId: reviewer.id,
          action: 'revoke',
        });
    } finally {
      try {
        if (granted) await director.send('DELETE', `${members}/${reviewer.id}`, undefined, key());
      } finally {
        await polaris('owner-remove', { sub: reviewer.sub, group: 'passbook_platform_admins' });
        await director.dispose();
      }
    }
  }
});
