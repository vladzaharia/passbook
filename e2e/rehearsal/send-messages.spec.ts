import { expect, test } from '@playwright/test';
import { lesson } from '../../src/shared/tours/lessons/send-messages/lesson.ts';
import { apiAs } from '../helpers/api.ts';
import { readSeed } from '../helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json', reducedMotion: 'reduce' });

const TEST = { 'x-passbook-mode': 'test' };
const pieces = [...new Set(lesson.chapters.flatMap((c) => c.needs ?? []))];

test.setTimeout(150_000);

test('send-messages: compose, an automatic message and a scheduled change tick, then Discard leaves none', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const orgId = readSeed().org.id;
  const watch = async (kind: string) =>
    (
      await api.send(
        'GET',
        `/api/v1/practice/observed?orgId=${orgId}&lessonId=${lesson.id}&kind=${kind}`,
        undefined,
        TEST,
      )
    ).items as { id: string; type: string; state: string | null }[];
  const mark = (kind: string, id: string) =>
    api.send(
      'POST',
      `/api/v1/practice/items?orgId=${orgId}`,
      { lessonId: lesson.id, kind, id },
      TEST,
    );
  let ruleId = '';
  let changeId = '';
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
    const template = kit.pieces.template?.id as string;
    expect(template).toBeTruthy();
    expect(await watch('broadcast')).toEqual([]);

    // The composer renders the anchors the first chapter points at.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/admin/messages/new?orgId=${orgId}`);
    for (const id of ['msg-templates', 'msg-quick', 'msg-text', 'msg-send'])
      await expect(page.locator(`[data-tour="${id}"]`).first()).toBeVisible();

    // A message sent now, an automatic message, and a scheduled field change, by the API the pages call.
    const sent = await api.send(
      'POST',
      '/api/v1/broadcasts',
      {
        orgId,
        kind: 'message',
        notify: true,
        send: 'now',
        target: { templateIds: [template] },
        patch: { message: 'Doors open at 8.' },
      },
      { ...TEST, 'Idempotency-Key': `rh10-msg-${Date.now()}` },
    );
    await mark('broadcast', sent.id);
    await expect
      .poll(async () => (await watch('broadcast')).find((b) => b.id === sent.id)?.state, {
        timeout: 30_000,
      })
      .toMatch(/sent|partial/);

    const rule = await api.send(
      'POST',
      '/api/v1/message-rules',
      {
        orgId,
        name: 'Practice',
        templateIds: [template],
        anchor: { kind: 'lastScan' },
        offset: { amount: 1, unit: 'day', when: 'after' },
        timeZone: 'America/Los_Angeles',
        message: 'See you again soon.',
      },
      TEST,
    );
    ruleId = rule.id;
    await mark('message-rule', ruleId);
    expect((await watch('message-rule')).map((r) => r.type)).toEqual(['rule']);

    const change = await api.send(
      'POST',
      '/api/v1/broadcasts',
      {
        orgId,
        kind: 'change',
        notify: false,
        send: 'schedule',
        at: Date.now() + 2 * 3600_000,
        target: { templateIds: [template] },
        patch: { note: 'Practice' },
      },
      { ...TEST, 'Idempotency-Key': `rh10-chg-${Date.now()}` },
    );
    changeId = change.id;
    await mark('broadcast', changeId);
    expect((await watch('broadcast')).find((b) => b.id === changeId)).toMatchObject({
      type: 'change',
      state: 'scheduled',
    });
    await page.goto(`/admin/messages/${changeId}?orgId=${orgId}`);
    await expect(page.locator('[data-tour="msg-cancel"]')).toBeVisible();
  } finally {
    const out = await api
      .send('POST', `/api/v1/practice/discard?orgId=${orgId}`, { lessonId: lesson.id }, TEST)
      .catch(() => ({ failed: ['discard'] }));
    expect(out.failed).toEqual([]);
    if (ruleId) {
      const gone = await api.ctx.get(`/api/v1/message-rules/${ruleId}`, { headers: TEST });
      expect(gone.status()).toBe(404);
    }
    if (changeId) {
      const row = await api.send('GET', `/api/v1/broadcasts/${changeId}`, undefined, TEST);
      expect(row.state).toBe('cancelled');
    }
    await api.dispose();
  }
});
