import { expect, test } from '@playwright/test';
import { lesson } from '../../src/shared/tours/lessons/open-a-door/lesson.ts';
import { apiAs } from '../helpers/api.ts';
import { readSeed } from '../helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json', reducedMotion: 'reduce' });

const TEST = { 'x-passbook-mode': 'test' };

/** The pieces the lesson's unblocked chapters name, in the order they are made. */
const pieces = [
  ...new Set(lesson.chapters.filter((c) => !c.blockedUntil).flatMap((c) => c.needs ?? [])),
];

test.setTimeout(150_000);

test('open-a-door: the kit, then a typed check-in on Scan as Admin shows in the lesson data', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const org = readSeed().org;
  const orgId = org.id;
  let made: Record<string, { id: string }> = {};
  try {
    const kit = await api.send(
      'POST',
      `/api/v1/practice/kit?orgId=${orgId}`,
      { lessonId: lesson.id, pieces },
      TEST,
    );
    made = kit.pieces;
    const session = made['session:door']?.id as string;
    const alex = made['pass:door-alex']?.id as string;
    expect(session && alex).toBeTruthy();

    // Chapter 1: open the scanner as an admin on Front door and check Alex in by a typed code.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/scan?admin=1&mode=test&orgId=${orgId}&sessionId=${session}`);
    await page.getByRole('combobox', { name: 'Organization', exact: true }).click();
    await page.getByRole('option', { name: org.name, exact: true }).click();
    await page.getByRole('button', { name: 'Join session', exact: true }).click();
    await page.getByTestId('scan-start').click();
    await expect(page.getByTestId('stage-inputs')).toBeVisible();
    await page.getByRole('button', { name: 'Search or type a code', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name, email or code' }).fill('alex@example.com');
    await page.locator('[data-lookup-result]', { hasText: 'Alex Morgan' }).click();
    await page.getByRole('button', { name: 'Let in', exact: true }).click();
    await expect(page.getByTestId('scan-result')).toContainText('Checked in');
    await expect(page.getByTestId('scan-verdict')).toBeVisible();

    // What the lesson's checks read: the scan-result and scanning-session rows.
    const scans = await api.send(
      'GET',
      `/api/v1/scans?orgId=${orgId}&passId=${alex}`,
      undefined,
      TEST,
    );
    expect(scans.items).toMatchObject([{ passId: alex, outcome: 'ok' }]);
    const sessions = await api.send(
      'GET',
      `/api/v1/scanning-sessions?orgId=${orgId}&limit=50`,
      undefined,
      TEST,
    );
    const row = sessions.items.find((s: { id: string }) => s.id === session);
    expect(row).toMatchObject({ today: 1 });
    expect(row.onlineCount).toBeGreaterThanOrEqual(1);

    // Chapter 2: undo, then check in again.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    const after = await api.send(
      'GET',
      `/api/v1/scans?orgId=${orgId}&passId=${alex}`,
      undefined,
      TEST,
    );
    expect(JSON.stringify(after.items)).toContain('undo');
  } finally {
    if (made['template:door'])
      await api
        .send('POST', `/api/v1/practice/discard?orgId=${orgId}`, { lessonId: lesson.id }, TEST)
        .catch(() => undefined);
    await api.dispose();
  }
});
