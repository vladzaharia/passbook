import { expect, test } from '@playwright/test';
import { scanId } from '../src/web/scan/platform/id.ts';
import { apiAs, createPass, GENERIC_BLUEPRINT, uid } from './helpers/api.ts';
import { publishTemplateVersion } from './helpers/releases.ts';
import { readSeed } from './helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });

test('Test event counts each person and saves two guests for one membership', async ({ page }) => {
  const api = await apiAs('admin');
  const orgId = readSeed().org.id;
  const name = uid('Member event');
  try {
    const template = await api.send('POST', `/api/v1/templates/${GENERIC_BLUEPRINT}/clone`, {
      orgId,
      name: uid('Membership'),
    });
    const release = await publishTemplateVersion(
      api,
      orgId,
      template.id,
      template.versions[0].version,
      'test',
    );
    const pass = await createPass(api, orgId, { mode: 'test', release });
    await page.addInitScript(() => localStorage.setItem('passbook-mode', 'test'));
    await page.goto(`/admin/scanning?orgId=${orgId}&tab=events`);
    await page.getByRole('button', { name: 'New event', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New event', exact: true });
    const next = () => dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await next();
    await dialog.getByRole('checkbox', { name: template.name, exact: true }).check();
    await next();
    const day = 86_400_000;
    const date = (offset: number) => new Date(Date.now() + offset).toISOString().slice(0, 16);
    await dialog.getByLabel('Scanning opens').fill(date(-day));
    await dialog.getByLabel('Scanning closes').fill(date(day));
    await next();
    await dialog.getByRole('switch', { name: 'Count each person' }).click();
    await dialog.getByRole('spinbutton', { name: 'Maximum inside' }).fill('50');
    await dialog.getByRole('spinbutton', { name: 'First admissions' }).fill('150');
    await expect(dialog.getByRole('radio', { name: /Not allowed/ })).toBeChecked();
    await next();
    await expect(dialog.getByText('No re-entry', { exact: true })).toBeVisible();
    const created = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/v1/scan-events'),
    );
    await dialog.getByRole('button', { name: 'Create event', exact: true }).click();
    expect(await (await created).json()).toMatchObject({
      mode: 'test',
      capacity: 50,
      hardLimit: true,
      unitAdmission: { arrivals: 150 },
      reentry: false,
    });
    await page.getByRole('link', { name, exact: true }).click();
    const choosePass = async () => {
      await expect(page.getByText('150 first admissions', { exact: true })).toBeVisible();
      await page.getByRole('combobox', { name: /Membership/ }).click();
      await page.getByRole('option', { name: pass.id.slice(-8) }).click();
    };
    await choosePass();
    await page.getByRole('combobox', { name: /Included guests/ }).click();
    await page.getByRole('option', { name: '2 guests', exact: true }).click();
    await page.getByRole('button', { name: 'Include 2 guests', exact: true }).click();
    const remaining = page.getByText('2 of 2 guests remaining', { exact: true });
    await expect(remaining).toBeVisible();
    await page.reload();
    await choosePass();
    await expect(remaining).toBeVisible();
    await page.getByRole('button', { name: 'Edit event', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit event', exact: true });
    await expect(edit.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(name);
    await expect(edit.getByRole('button', { name: /^(Schedule|Limits)/ })).toHaveCount(0);
  } finally {
    await api.dispose();
  }
});

test('event setup, session assignment and scan history undo', async ({ page }) => {
  const api = await apiAs('admin');
  const orgId = readSeed().org.id;
  const name = uid('Door event');
  const template = await api.send('POST', `/api/v1/templates/${GENERIC_BLUEPRINT}/clone`, {
    orgId,
    name: uid('Event template'),
  });
  const release = await publishTemplateVersion(
    api,
    orgId,
    template.id,
    template.versions[0].version,
  );
  const sessionName = uid('Event session');
  const pass = await createPass(api, orgId, {
    holder: 'Admin Door Guest',
    templateId: template.id,
    release,
    memberId: uid('ADMINDOOR'),
  });
  try {
    await api.send('POST', '/api/v1/scanning-sessions', {
      orgId,
      name: sessionName,
      accepts: { templateIds: [template.id] },
      timeZone: 'UTC',
    });
    await page.goto(`/admin/scanning?orgId=${orgId}&tab=events`);
    await page.getByRole('button', { name: 'New event', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New event', exact: true });
    const next = () => dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await dialog
      .getByRole('textbox', { name: 'Note for staff', exact: true })
      .fill('Check the ticket name.');
    await expect(page.getByText('22/140')).toBeVisible();
    await next();
    await page.getByRole('checkbox', { name: template.name, exact: true }).check();
    await next();
    const opens = new Date(Date.now() - 60_000);
    const closes = new Date(Date.now() + 3_600_000);
    const local = (date: Date) =>
      new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await page.getByLabel('Scanning opens').fill(local(opens));
    await page.getByLabel('Scanning closes').fill(local(closes));
    await next();
    await next();
    await page.getByRole('button', { name: 'Create event', exact: true }).click();
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Sessions' })).toBeVisible();
    await expect(page.getByText('Check the ticket name.')).toBeVisible();
    await page.getByRole('button', { name: 'Add to a session', exact: true }).click();
    await page.getByRole('checkbox', { name: sessionName, exact: true }).check();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('link', { name: sessionName, exact: true })).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath('scanner-event-admin.png'),
      fullPage: true,
    });
    const outcome = await api.send('POST', '/api/v1/scan/actions', {
      scope: { orgId, timeZone: 'UTC' },
      input: { passId: pass.id, method: 'manual' },
      actionId: 'check_in',
      idempotencyKey: scanId(),
      clientTs: Date.now(),
    });
    expect(outcome.kind).toBe('ok');
    await page.goto(`/admin/scanning?orgId=${orgId}&tab=activity&q=Admin%20Door%20Guest`);
    const row = page.getByRole('row').filter({ hasText: 'Admin Door Guest' });
    await row.getByRole('button').click();
    await expect(page.getByRole('dialog', { name: 'Scan', exact: true })).toContainText(
      'Admin scan',
    );
    await page.getByRole('button', { name: 'Undo check-in', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Undo check-in?');
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Undo check-in', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The dialog closes before the undo request settles; poll the history instead of racing it.
    await expect
      .poll(async () => {
        const undone = await api.get(
          `/api/v1/scans?orgId=${orgId}&outcome=undone&q=Admin%20Door%20Guest`,
        );
        return undone.items.some((r: { id: string }) => r.id === outcome.scanId);
      })
      .toBe(true);
  } finally {
    await api.dispose();
  }
});
