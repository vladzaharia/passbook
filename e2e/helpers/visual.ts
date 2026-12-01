import type { Page } from '@playwright/test';

/** Opens a `/scan?visual=1` gallery page and waits until the lazy gallery has mounted. */
export async function gotoVisual(page: Page, url: string) {
  await page.goto(url);
  await page.locator('html[data-visual-ready]').waitFor({ state: 'attached' });
}
