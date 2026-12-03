import { expect, test } from '@playwright/test';
import { e2eOrigin } from '../tools/lib/e2e-ports.ts';
import { apiAs, requireActiveTemplateRelease, uid } from './helpers/api.ts';
import { publishTemplateVersion } from './helpers/releases.ts';
import { readSeed } from './helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.setTimeout(120_000);

const BALANCE = 'baked:starter-store-card';

test('issuing from a blueprint is refused; a template made from it issues', async () => {
  const seed = readSeed();
  const api = await apiAs('admin');
  try {
    // The blueprint keeps its system release for older passes, but never issues a new one.
    const release = await requireActiveTemplateRelease(api, seed.org.id, BALANCE, 'live');
    const refused = await api.ctx.post('/api/v1/passes', {
      headers: {
        Origin: e2eOrigin,
        'X-CSRF-Token': (await (await api.ctx.get('/api/v1/session')).json()).csrfToken,
        'Idempotency-Key': uid('bp'),
      },
      data: {
        orgId: seed.org.id,
        templateId: BALANCE,
        templateVersion: release.version,
        releaseId: release.id,
        releaseGeneration: release.generation,
        mode: 'live',
        input: { holder: 'Refused', cardNumber: 'CARD-1', balance: 5, currency: 'USD' },
      },
    });
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'TEMPLATE_IS_BLUEPRINT' });
  } finally {
    await api.dispose();
  }
});

test('one tile per family: Access holds six variants in a select, Travel two in segments', async ({
  page,
}) => {
  const seed = readSeed();
  await page.goto(`/admin/blueprints?orgId=${encodeURIComponent(seed.org.id)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Blueprints' })).toBeVisible();
  const tileOf = (family: string) =>
    page.getByRole('listitem').filter({
      has: page.getByRole('link', { name: new RegExp(`^${family},`) }),
    });
  // A real pointer click: the tile's link cover must not swallow it.
  const travel = tileOf('Travel');
  const flightOrTransit = travel.getByRole('radiogroup', { name: 'Travel variant' });
  await flightOrTransit.getByRole('radio', { name: 'Transit', exact: true }).click();
  await expect(
    travel.getByRole('button', { name: 'Use Transit ticket', exact: true }),
  ).toBeVisible();
  const events = tileOf('Events');
  await events
    .getByRole('radiogroup', { name: 'Events variant' })
    .getByRole('radio', { name: 'Timed', exact: true })
    .click();
  await expect(events.getByRole('button', { name: 'Use Timed ticket', exact: true })).toBeVisible();
  const access = tileOf('Access');
  await access.getByRole('combobox', { name: /Access variant/ }).click();
  await page.getByRole('option', { name: 'Staff', exact: true }).click();
  await expect(access.getByRole('button', { name: 'Use Staff badge', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Staff badge$/ })).toHaveCount(0);
});

test('a blueprint page still opens for any family member', async ({ page }) => {
  const seed = readSeed();
  await page.goto(
    `/admin/blueprints/${encodeURIComponent('baked:starter-staff-badge')}?orgId=${encodeURIComponent(seed.org.id)}`,
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Staff badge' })).toBeVisible();
});

test('Use blueprint: designer draft, Create template, release, then a pass', async ({ page }) => {
  const seed = readSeed();
  const name = `Gym balance ${uid('b')}`;
  await page.goto(`/admin/blueprints?orgId=${encodeURIComponent(seed.org.id)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Blueprints' })).toBeVisible();
  await page.getByRole('button', { name: 'Use Balance card' }).click();
  // Use leads to Make it yours (the org is in scope); the designer is one button away.
  await expect(page.getByRole('heading', { level: 1, name: 'Make it yours' })).toBeVisible();
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
  await page.getByRole('button', { name: 'Open designer' }).click();

  await page.waitForURL((u) => u.pathname.endsWith('/templates/new'));
  await expect(page.getByRole('heading', { level: 1, name: `Design ${name}` })).toBeVisible();
  await expect(page.getByText('Not saved', { exact: true })).toBeVisible();
  // Create template waits for a clean check, like Save version.
  await expect(page.getByRole('region', { name: 'Issues' }).getByRole('status')).toHaveText(
    /to review|None/,
    { timeout: 30_000 },
  );
  await page.getByRole('button', { name: 'Create template' }).click();
  await page.waitForURL((u) => /^\/admin\/o\/[^/]+\/templates\/[0-9a-f-]+$/.test(u.pathname));
  await expect(page.getByText('From Balance card')).toBeVisible();
  const templateId = new URL(page.url()).pathname.split('/').pop() as string;

  const api = await apiAs('admin');
  try {
    const detail = await api.get<{
      fromBlueprint: { id: string };
      versions: { version: string }[];
    }>(`/api/v1/templates/${templateId}?orgId=${encodeURIComponent(seed.org.id)}`);
    expect(detail.fromBlueprint.id).toBe(BALANCE);
    const version = detail.versions[0]?.version;
    if (!version) throw new Error('The new template has no version');
    // Release review applies as to any template: another user approves before it issues.
    const release = await publishTemplateVersion(api, seed.org.id, templateId, version);
    const pass = await api.send(
      'POST',
      '/api/v1/passes',
      {
        orgId: seed.org.id,
        templateId,
        templateVersion: release.version,
        releaseId: release.id,
        releaseGeneration: release.generation,
        mode: 'live',
        input: { holder: 'Alex Morgan', cardNumber: uid('CARD'), balance: 25, currency: 'USD' },
      },
      { 'Idempotency-Key': uid('bp-pass') },
    );
    expect(pass).toMatchObject({ templateId, orgId: seed.org.id, status: 'active' });
  } finally {
    await api.dispose();
  }
});
