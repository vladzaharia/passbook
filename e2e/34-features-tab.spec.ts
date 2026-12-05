import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { apiAs, recentAdminApi, uid } from './helpers/api.ts';
import { test } from './helpers/recent-test.ts';

// Set MT3_SHOTS to a folder to save the visual sweep: 3 widths x 2 themes per screen.
const SHOTS = process.env.MT3_SHOTS;
const SIZES = [
  { name: '1440', width: 1440, height: 900 },
  { name: '820', width: 820, height: 1180 },
  { name: '390', width: 390, height: 844 },
] as const;

async function sweep(
  page: Page,
  url: string,
  name: string,
  ready: () => Promise<void>,
  fullPage = true,
) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const size of SIZES) {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(url);
      await ready();
      await page.screenshot({ path: `${SHOTS}/${name}-${size.name}-${scheme}.png`, fullPage });
    }
  }
}

test.describe('org plan tab', () => {
  test.describe.configure({ mode: 'serial' });

  test('a platform admin previews a preset, applies it, overrides a feature; audit records both', async ({
    page,
  }) => {
    // The override write below needs a recent sign-in, like the page's own.
    const api = await recentAdminApi();
    const name = uid('Features');
    const org = await api.send<{ id: string }>('POST', '/api/v1/orgs', {
      name,
      slug: name.toLowerCase(),
      preset: 'legacy',
    });
    const url = `/admin/platform/orgs/${org.id}?tab=plan`;
    const label = (text: string) => page.locator('label', { hasText: text }).first();
    const pick = async (preset: string) => {
      await page.getByRole('button', { name: 'Change plan' }).click();
      await label(preset).click();
      await expect(page.getByText(`${preset} instead of Unlimited`).first()).toBeVisible();
    };
    const openForm = async () => {
      await page.getByRole('button', { name: 'Add override' }).click();
      await page.getByRole('combobox', { name: 'Find a feature' }).fill('Paper and card');
      await page.getByRole('option', { name: /Paper and card/ }).click();
      await expect(page.getByRole('dialog', { name: 'Override Paper and card' })).toBeVisible();
    };
    try {
      await page.goto(url);
      await expect(
        page.getByRole('heading', { name: 'Plan', level: 2, exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Change plan' }).click();
      await expect(page.getByRole('radio', { name: 'Unlimited' })).toBeChecked();
      await page.keyboard.press('Escape');
      const ready = async () => {
        await expect(page.getByRole('heading', { name: /Everything included/ })).toBeVisible();
      };
      await sweep(page, url, 'features-default', ready);
      await sweep(page, url, 'features-pick', async () => {
        await ready();
        await pick('Stub');
      });
      await sweep(
        page,
        url,
        'features-confirm',
        async () => {
          await ready();
          await pick('Stub');
          await page.getByRole('button', { name: 'Apply Stub' }).click();
          await expect(page.getByRole('alertdialog')).toBeVisible();
          await page.waitForTimeout(300);
        },
        false,
      );

      // Apply Stub from the UI: nothing is saved until the confirm.
      await page.goto(url);
      await pick('Stub');
      await page.getByRole('button', { name: 'Apply Stub' }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Apply', exact: true })
        .click();
      await expect(page.getByRole('dialog', { name: 'Change plan' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Change plan' }).click();
      await expect(page.getByRole('radio', { name: /Stub/ })).toBeChecked();
      await page.keyboard.press('Escape');

      // One override with a note and an expiry, written through the API.
      const read = () =>
        api.get<{ revision: number }>(`/api/v1/platform/orgs/${org.id}/entitlements`);
      await api.send('PUT', `/api/v1/platform/orgs/${org.id}/entitlements`, {
        expectedRevision: (await read()).revision,
        preset: 'trial',
        overrides: {
          'api.keys': {
            value: 5,
            note: 'Pilot with Northwind',
            expiresAt: Date.now() + 30 * 86_400_000,
          },
        },
      });
      await sweep(
        page,
        url,
        'features-override-form',
        async () => {
          await ready();
          await openForm();
          await page.getByRole('radio', { name: 'On' }).click();
          await page.getByLabel('Note').fill('Pilot with Northwind, two weeks');
          await page.waitForTimeout(300);
        },
        false,
      );

      // Override Paper and card from the UI.
      await page.goto(url);
      await openForm();
      await page.getByRole('radio', { name: 'On' }).click();
      await page.getByLabel('Note').fill('Pilot with Northwind');
      await page.getByRole('button', { name: 'Continue' }).click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm.getByText('Changes 1 feature: 1 turns on.')).toBeVisible();
      await sweep(
        page,
        url,
        'features-override-confirm',
        async () => {
          await ready();
          await openForm();
          await page.getByRole('radio', { name: 'On' }).click();
          await page.getByRole('button', { name: 'Continue' }).click();
          await expect(page.getByRole('alertdialog')).toBeVisible();
          await page.waitForTimeout(300);
        },
        false,
      );
      await page.goto(url);
      await openForm();
      await page.getByRole('radio', { name: 'On' }).click();
      await page.getByLabel('Note').fill('Pilot with Northwind');
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Override' }).click();
      await expect(
        page
          .getByRole('list', { name: 'Changed for this org' })
          .locator('[data-row-id="print"]')
          .getByText('Override'),
      ).toBeVisible();

      await sweep(page, url, 'features-overridden', ready);

      // The platform audit shows what changed in the feature names.
      const audit = `/admin/platform/audit?filterOrgId=${org.id}`;
      await page.goto(audit);
      await expect(
        page.getByRole('button', { name: /Organization features changed/ }).first(),
      ).toBeVisible();
      await sweep(
        page,
        audit,
        'features-audit',
        async () => {
          await page
            .getByRole('button', { name: /Organization features changed/ })
            .first()
            .click();
          await expect(page.getByRole('heading', { name: 'What changed' })).toBeVisible();
          await page.waitForTimeout(400);
        },
        false,
      );

      // The page's other tab is unchanged.
      const overview = `/admin/platform/orgs/${org.id}`;
      await sweep(page, overview, 'features-overview', async () => {
        await expect(page.getByRole('tab', { name: 'Overview', selected: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Overview', level: 2 })).toBeVisible();
      });
    } finally {
      await api.dispose();
    }
  });

  test('an org with no features row says so and offers one Apply plan action', async ({ page }) => {
    const api = await apiAs('admin');
    try {
      const name = uid('Nofeatures');
      const org = await api.send<{ id: string }>('POST', '/api/v1/orgs', {
        name,
        slug: name.toLowerCase(),
      });
      const real = await api.get<Record<string, unknown>>(
        `/api/v1/platform/orgs/${org.id}/entitlements`,
      );
      // The row cannot be removed through the app (that is the point), so the read is faked.
      const empty = {
        ...real,
        preset: null,
        presetLabel: null,
        revision: 0,
        updatedAt: null,
        items: [],
      };
      await page.route(`**/api/v1/platform/orgs/${org.id}/entitlements`, (route) =>
        route.request().method() === 'GET' ? route.fulfill({ json: empty }) : route.continue(),
      );
      const url = `/admin/platform/orgs/${org.id}?tab=plan`;
      await page.goto(url);
      await expect(page.getByText('No features set')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Apply plan' })).toBeDisabled();
      await page.locator('label', { hasText: 'Season Pass' }).first().click();
      await expect(page.getByRole('button', { name: 'Apply plan' })).toBeEnabled();
      await sweep(page, url, 'features-empty', async () => {
        await expect(page.getByText('No features set')).toBeVisible();
        await page.locator('label', { hasText: 'Season Pass' }).first().click();
      });
    } finally {
      await api.dispose();
    }
  });

  test('the legacy features tab lands on Plan', async ({ page }) => {
    const api = await apiAs('admin');
    try {
      const name = uid('Legacytab');
      const org = await api.send<{ id: string }>('POST', '/api/v1/orgs', {
        name,
        slug: name.toLowerCase(),
        preset: 'trial',
      });
      await page.goto(`/admin/platform/orgs/${org.id}?tab=features`);
      await expect(page.getByRole('tab', { name: 'Plan', selected: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Change plan' })).toBeVisible();
    } finally {
      await api.dispose();
    }
  });
});
