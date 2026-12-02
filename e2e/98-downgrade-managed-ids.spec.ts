import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { apiAs, BASE, createPass, requireActiveTemplateRelease, uid } from './helpers/api.ts';
import { stepUpAdmin } from './helpers/auth.ts';
import { d1 } from './helpers/platform-root.ts';
import { templateFromBlueprint } from './helpers/releases.ts';

const DIR = process.env.SHOTS_DIR;

test.use({ storageState: 'e2e/.auth/admin.json' });
test.setTimeout(120_000);

/** An All Access org with two brands and managed Apple IDs on the org and on each brand. */
async function allAccessOrg() {
  const api = await apiAs('admin');
  const slug = uid('down98').toLowerCase();
  const org = await api.send<{ id: string }>('POST', '/api/v1/orgs', {
    slug,
    name: `Downgrade ${slug}`,
    addMe: true,
    preset: 'premium',
  });
  const orgId = org.id;
  d1(`DELETE FROM billing_subscriptions WHERE org_id = '${orgId}'`);
  d1(`INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
      VALUES ('sub-${slug}', '${orgId}', 1, 'premium', 'month', 'active', 1, 'admin')`);
  const brands = ['Kids Club', 'Teens'].map((name, i) => {
    const id = `brand-${slug}-${i}`;
    d1(`INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
        VALUES ('${id}', '${orgId}', '${name}', '{}', 'active', 1, ${i + 1}, ${i + 1})`);
    return id;
  });
  const owners: (string | null)[] = [null, ...brands];
  const ids = owners.map((brandId, i) => {
    const id = `ident-${slug}-${i}`;
    d1(`INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at, provenance, brand_id)
        VALUES ('${id}', '${orgId}', 'pass.test.${slug}.${i}', 'pass.test.${slug}.${i}', 'TEAM123456', 'env', 'X', 0, ${i + 1}, 'managed', ${brandId ? `'${brandId}'` : 'NULL'})`);
    return id;
  });
  return { api, orgId, ids };
}

const path = (orgId: string, tail: string) => `/api/v1/orgs/${orgId}/billing/${tail}`;

test('All Access to Backstage is refused while managed IDs are held, and allowed with kept add-ons', async ({
  page,
}) => {
  await stepUpAdmin(page);
  const { api, orgId, ids } = await allAccessOrg();
  const template = await templateFromBlueprint(api, orgId, 'Downgrade card');
  const pass = await createPass(api, orgId, {
    email: `${uid('p98')}@example.com`,
    release: await requireActiveTemplateRelease(api, orgId, template.id),
  });

  const csrf = ((await (await api.ctx.get('/api/v1/session')).json()) as { csrfToken: string })
    .csrfToken;
  const refused = await api.ctx.fetch(path(orgId, 'plan-change'), {
    method: 'POST',
    data: { plan: 'business', interval: 'month' },
    headers: { Origin: BASE, 'X-CSRF-Token': csrf, 'Idempotency-Key': uid('idem') },
  });
  expect(refused.status()).toBe(409);
  const body = await refused.json();
  expect(body).toMatchObject({ code: 'OVER_NEW_LIMIT', need: 3, limit: 0 });
  expect(body.issues).toHaveLength(5);

  await page.goto(`/admin/o/${orgId}/plan`);
  const plans = page.getByRole('region', { name: 'Plans' });
  await plans.getByRole('listitem').filter({ hasText: 'Backstage' }).getByRole('button').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('3 over')).toBeVisible();
  const apply = dialog.getByRole('button', { name: 'Switch plan' });
  await expect(apply).toBeDisabled();
  if (DIR) {
    mkdirSync(DIR, { recursive: true });
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [390, 820, 1440]) {
        await page.setViewportSize({ width, height: width < 600 ? 900 : 1000 });
        await page.screenshot({ path: `${DIR}/refusal-${width}-${scheme}.png` });
      }
    }
  }

  for (const keep of await dialog.getByRole('checkbox').all()) await keep.check();
  await expect(apply).toBeEnabled();
  const applied = page.waitForResponse(
    (r) => r.url().endsWith('/billing/plan-change') && r.request().method() === 'POST',
  );
  await apply.click();
  expect((await applied).status()).toBe(200);

  // Passes still update after the downgrade is scheduled.
  const patched = await api.ctx.fetch(`/api/v1/passes/${pass.id}`, {
    method: 'PATCH',
    data: { externalId: uid('ext98') },
    headers: { Origin: BASE, 'X-CSRF-Token': csrf },
  });
  expect(patched.status(), await patched.text()).toBe(200);

  // Retiring the IDs lets the plain downgrade through.
  const again = await apiAs('admin');
  for (const id of ids)
    d1(`UPDATE signing_identities SET issuing = 0, retired_at = 1 WHERE id = '${id}'`);
  d1(`UPDATE brands SET status = 'archived' WHERE org_id = '${orgId}'`);
  const preview = await again.get<{ keep: { addonId: string }[]; overLimit?: unknown[] }>(
    `${path(orgId, 'plan-change/preview')}?plan=business&interval=month`,
  );
  expect(preview.keep.map((k) => k.addonId)).not.toContain('managed-pass-type-id');
  expect(preview.overLimit ?? []).toEqual([]);
  await again.dispose();
  await api.dispose();
});
