import { expect, type Page, test } from '@playwright/test';
import { gotoVisual } from './helpers/visual.ts';

// The compact Console (640-1023 px): one pane at a time, the record in front with Back.
const sizes = [
  { width: 669, height: 840 },
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
];

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const size of sizes)
  for (const input of ['touch', 'keys'] as const)
    test(`compact Console list and record at ${size.width}x${size.height} (${input})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await gotoVisual(page, `/scan?visual=1&surface=operator&case=search&input=${input}`);
      const app = page.getByTestId('operator-workspace');
      await expect(app).toHaveAttribute('data-tier', 'compact');
      await expect(app).toHaveAttribute('data-input', input);

      // The list shows.
      const result = page.getByTestId('op-result').first();
      // Machine load only: the gallery fetches its chunks cold.
      await expect(result).toBeVisible({ timeout: 20_000 });
      await expect(app).toHaveAttribute('data-record', 'closed');
      await expectNoHorizontalOverflow(page);

      // Opening a record brings it to the front with Back.
      await result.click();
      await expect(app).toHaveAttribute('data-record', 'open');
      const back = page.getByRole('button', { name: /^Back/ });
      await expect(back).toBeVisible();
      // The list stays mounted behind the record: inert, and the record is what sits on top.
      await expect(page.locator('.op-panel')).toHaveAttribute('inert', '');
      const box = await result.boundingBox();
      if (!box) throw new Error('result has no box');
      const onTop = await page.evaluate(
        ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.op-record-pane')),
        [box.x + box.width / 2, box.y + box.height / 2] as const,
      );
      expect(onTop).toBe(true);
      await expectNoHorizontalOverflow(page);

      // Back returns to the list.
      await back.click();
      await expect(app).toHaveAttribute('data-record', 'closed');
      await expect(page.getByTestId('op-result').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
