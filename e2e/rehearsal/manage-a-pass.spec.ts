import { expect, test } from '@playwright/test';
import { lesson } from '../../src/shared/tours/lessons/manage-a-pass/lesson.ts';
import { apiAs } from '../helpers/api.ts';
import { readSeed } from '../helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json', reducedMotion: 'reduce' });

const TEST = { 'x-passbook-mode': 'test' };
const pieces = [...new Set(lesson.chapters.flatMap((c) => c.needs ?? []))];

test.setTimeout(150_000);

test('manage-a-pass: browse the kit pass, act on it, see each action observed, then Discard', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const orgId = readSeed().org.id;
  let alex = '';
  const observed = async () =>
    (
      await api.send(
        'GET',
        `/api/v1/practice/observed?orgId=${orgId}&lessonId=${lesson.id}&kind=pass-action`,
        undefined,
        TEST,
      )
    ).items as { type: string }[];
  try {
    await api.send(
      'PUT',
      `/api/v1/me/tours/${lesson.id}?orgId=${orgId}`,
      { status: 'started', step: 0, version: lesson.version, chapter: 0, context: null },
      TEST,
    );
    const kit = await api.send(
      'POST',
      `/api/v1/practice/kit?orgId=${orgId}`,
      { lessonId: lesson.id, pieces },
      TEST,
    );
    alex = kit.pieces['pass:alex']?.id as string;
    expect(alex).toBeTruthy();
    expect(await observed()).toEqual([]);

    // Chapter 1: the Devices and Sync log tabs render their anchors.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/admin/o/${orgId}/passes/${alex}?tab=devices`);
    await expect(page.locator('[data-tour="pass-tab-devices"]')).toHaveAttribute(
      'data-state',
      'active',
    );
    await page.locator('[data-tour="pass-tab-sync"]').click();
    await expect(page.locator('[data-tour="pass-tab-sync"]')).toHaveAttribute(
      'data-state',
      'active',
    );

    // Chapter 3 actions through the API the buttons call; chapter 2's anchors are on the Fields tab.
    await page.locator('[data-tour="pass-tab-fields"]').click();
    await expect(page.locator('[data-tour="pass-more"]')).toBeVisible();
    await api.send('POST', `/api/v1/passes/${alex}/refresh`, {}, TEST);
    await api.send('POST', `/api/v1/passes/${alex}/rotate-link`, {}, TEST);
    await api.send('POST', `/api/v1/passes/${alex}/void`, { reason: 'practice' }, TEST);
    await api.send('POST', `/api/v1/passes/${alex}/unvoid`, {}, TEST);
    await expect
      .poll(async () => (await observed()).map((r) => r.type).sort(), { timeout: 20_000 })
      .toEqual(expect.arrayContaining(['rotate', 'void', 'unvoid']));
  } finally {
    const out = await api
      .send('POST', `/api/v1/practice/discard?orgId=${orgId}`, { lessonId: lesson.id }, TEST)
      .catch(() => ({ failed: ['discard'] }));
    expect(out.failed).toEqual([]);
    if (alex) {
      const gone = await api.ctx.get(`/api/v1/passes/${alex}`, { headers: TEST });
      expect(gone.status()).toBe(404);
    }
    await api.dispose();
  }
});
