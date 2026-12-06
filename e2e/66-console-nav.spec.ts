import { expect, test } from '@playwright/test';

test.use({ storageState: 'e2e/.auth/admin.json' });

/** Console navigation switches at once: no frame shows the old page once the path has changed. */
test('a sidebar click never shows the old page under the new path', async ({ page }) => {
  await page.goto('/admin/platform');
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Admin' });
  await expect(nav.getByRole('link', { name: 'Users' })).toBeVisible();

  for (const [link, heading, path] of [
    ['Users', 'Users', '/admin/platform/users'],
    ['Audit log', 'Audit log', '/admin/platform/audit'],
  ] as const) {
    await page.goto('/admin/platform');
    await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
    // Sample every frame and mutation after the click, until the destination's heading shows.
    await page.evaluate(
      ({ path, heading }) => {
        const w = window as unknown as { __stale: string[]; __done: boolean };
        w.__stale = [];
        w.__done = false;
        const visible = (el: Element) => (el as HTMLElement).checkVisibility?.() ?? true;
        const sample = () => {
          const h1 = [...document.querySelectorAll('h1')].filter(visible).map((h) => h.textContent);
          if (location.pathname === path && h1.includes('Overview'))
            w.__stale.push(location.pathname);
          if (h1.includes(heading)) w.__done = true;
        };
        new MutationObserver(sample).observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
        });
        const tick = () => {
          sample();
          if (!w.__done) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { path, heading },
    );
    await nav.getByRole('link', { name: link }).click();
    await expect(nav.getByRole('link', { name: link })).toHaveAttribute('aria-current', 'page');
    await page.waitForFunction(() => (window as unknown as { __done: boolean }).__done);
    expect(await page.evaluate(() => (window as unknown as { __stale: string[] }).__stale)).toEqual(
      [],
    );
  }
});
