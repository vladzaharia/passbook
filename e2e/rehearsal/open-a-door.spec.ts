import { expect, type Page, test } from '@playwright/test';
import { lesson } from '../../src/shared/tours/lessons/open-a-door/lesson.ts';
import { apiAs } from '../helpers/api.ts';
import { readSeed } from '../helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json', reducedMotion: 'reduce' });

const TEST = { 'x-passbook-mode': 'test' };
const SHOTS = process.env.RH11_SHOTS;
const chapters = lesson.chapters.filter((c) => !c.blockedUntil);
const pieces = [...new Set(chapters.flatMap((c) => c.needs ?? []))];
// The Console polls the scanner's data every 3 s.
const TICK = { timeout: 30_000 };

test.setTimeout(400_000);

async function startScanner(page: Page, orgId: string, orgName: string, session: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/scan?admin=1&mode=test&orgId=${orgId}&sessionId=${session}`);
  await page.getByRole('combobox', { name: 'Organization', exact: true }).click();
  await page.getByRole('option', { name: orgName, exact: true }).click();
  await page.getByRole('button', { name: 'Join session', exact: true }).click();
  await page.getByTestId('scan-start').click();
  await expect(page.getByTestId('stage-inputs')).toBeVisible();
}

async function checkIn(page: Page, email: string, name: string) {
  await page.getByRole('button', { name: 'Search or type a code', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name, email or code' }).fill(email);
  await page.locator('[data-lookup-result]', { hasText: name }).click();
  await page.getByRole('button', { name: 'Let in', exact: true }).click();
  await expect(page.getByTestId('scan-result')).toContainText('Checked in');
}

test('open-a-door: every chapter ticks in the Console as the scanner is used', async ({
  page,
  context,
}) => {
  const api = await apiAs('admin');
  const org = readSeed().org;
  const orgId = org.id;
  let started = false;
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/admin/scanning?orgId=${encodeURIComponent(orgId)}`);
    await page.getByRole('button', { name: 'Rehearsal', exact: true }).click();
    await page
      .getByRole('region', { name: 'All lessons' })
      .getByRole('button', { name: new RegExp(lesson.title) })
      .click();
    started = true;
    const panel = page.locator('[data-lesson-panel]');
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel).toContainText('Step 1 of', { timeout: 60_000 });

    // The lesson made its kit; the scanner joins its door session.
    const kit = await api.send(
      'POST',
      `/api/v1/practice/kit?orgId=${orgId}`,
      { lessonId: lesson.id, pieces },
      TEST,
    );
    const session = kit.pieces['session:door']?.id as string;
    const alex = kit.pieces['pass:door-alex']?.id as string;
    expect(session && alex).toBeTruthy();
    const tick = (n: number) =>
      expect(panel.getByText(`${chapters[n]?.title}, done`)).toBeAttached(TICK);
    const step = (title: string) =>
      expect(panel.getByRole('heading', { name: title })).toBeVisible(TICK);
    const next = async () => panel.getByRole('button', { name: 'Next', exact: true }).click();

    const scanner = await context.newPage();
    await startScanner(scanner, orgId, org.name, session);

    // Chapter 1: the session is open, then Alex is checked in.
    await checkIn(scanner, 'alex@example.com', 'Alex Morgan');
    await tick(0);

    // Chapter 2: the verdict, an undo, then Alex again. The undo does not count as a second check-in.
    await page.bringToFront();
    await step(lesson.chapters[1]?.steps[0]?.title ?? '');
    await next();
    const again = lesson.chapters[1]?.steps[2]?.title ?? '';
    await scanner.bringToFront();
    await scanner.getByRole('button', { name: 'Undo', exact: true }).click();
    const scans = await api.send(
      'GET',
      `/api/v1/scans?orgId=${orgId}&passId=${alex}`,
      undefined,
      TEST,
    );
    expect(scans.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'check_in', passId: alex, undoneAt: expect.any(Number) }),
      ]),
    );
    await page.bringToFront();
    await step(again);
    await page.waitForTimeout(7_000);
    await expect(panel.getByText(`${chapters[1]?.title}, done`)).toHaveCount(0);
    await scanner.bringToFront();
    await checkIn(scanner, 'alex@example.com', 'Alex Morgan');
    await page.bringToFront();
    await tick(1);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-e2e-1440.png` });

    // Chapter 3: Recent, then Maya and Leo.
    await next();
    await scanner.bringToFront();
    await checkIn(scanner, 'maya@example.com', 'Maya');
    await checkIn(scanner, 'leo@example.com', 'Leo');
    await page.bringToFront();
    await tick(2);

    // A dev build also runs the chapters that wait on unlanded work: skip each until the lesson ends.
    const discard = panel.getByRole('button', { name: 'Discard', exact: true });
    const skip = panel.getByRole('button', { name: 'Skip step', exact: true });
    for (let held = lesson.chapters.length - chapters.length; held > 0; held--) {
      await expect(skip.or(discard)).toBeVisible(TICK);
      if (await skip.isVisible()) await skip.click();
    }

    // The lesson ends; Discard removes every kit row.
    await expect(discard).toBeVisible(TICK);
    await discard.click();
    await expect(panel).toBeHidden({ timeout: 60_000 });
    started = false;
    const left = await api.send(
      'GET',
      `/api/v1/practice?orgId=${orgId}&lessonId=${lesson.id}`,
      undefined,
      TEST,
    );
    expect(JSON.stringify(left)).not.toContain(session);
    const sessions = await api.send(
      'GET',
      `/api/v1/scanning-sessions?orgId=${orgId}&limit=50`,
      undefined,
      TEST,
    );
    expect(sessions.items.find((s: { id: string }) => s.id === session)).toBeUndefined();
    // Every kit row kind is gone: the passes, the door template and the session.
    for (const piece of pieces) expect(JSON.stringify(left)).not.toContain(kit.pieces[piece]?.id);
    const tpl = await api
      .send(
        'GET',
        `/api/v1/templates/${kit.pieces['template:door']?.id}?orgId=${orgId}`,
        undefined,
        TEST,
      )
      .catch(() => null);
    expect(tpl === null || tpl.status === 'archived').toBe(true);
    const passes = await api.send(
      'GET',
      `/api/v1/passes?orgId=${orgId}&limit=100`,
      undefined,
      TEST,
    );
    const remaining = new Set((passes.items ?? []).map((p: { id: string }) => p.id));
    for (const piece of pieces.filter((p) => p.startsWith('pass:')))
      expect(remaining.has(kit.pieces[piece]?.id)).toBe(false);
  } finally {
    if (started)
      await api.send(
        'POST',
        `/api/v1/practice/discard?orgId=${orgId}`,
        { lessonId: lesson.id },
        TEST,
      );
    await api.dispose();
  }
});
