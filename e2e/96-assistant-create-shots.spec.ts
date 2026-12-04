import { mkdirSync } from 'node:fs';
import { expect, type Page, type Route, test } from '@playwright/test';
import type { PassJson } from '../src/passkit/types.ts';
import type { AssistantRun, AssistantStatus } from '../src/shared/contracts/assistant.ts';
import { normalize } from '../src/shared/pass-view/index.ts';
import { readSeed } from './helpers/seed.ts';
import { capture } from './helpers/shots.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.setTimeout(240_000);

/** The create flow's screens against mocked assistant answers. SHOTS_DIR names the folder; unset, only the assertions run. */
const DIR = process.env.SHOTS_DIR;
const VIEWS = [
  [1440, 900],
  [820, 1112],
  [390, 844],
] as const;

const status = (over: Partial<AssistantStatus> & { used?: number; limit?: number | null } = {}) => {
  const { used = 40, limit = 300, ...rest } = over;
  return {
    available: true,
    reason: null,
    paused: false,
    nextPlan: null,
    banner: null,
    credits: { used, limit, resetsAt: Date.UTC(2026, 11, 1, 12), timeZone: 'America/Los_Angeles' },
    ...rest,
  } satisfies AssistantStatus;
};
const run = (over: Partial<AssistantRun> = {}): AssistantRun => ({
  id: 'run1',
  threadId: 'th1',
  kind: 'create',
  status: 'running',
  operationId: null,
  phase: 'drafting',
  phaseDetail: 'Membership',
  interim: 'Laying out the front of the card',
  credits: { reserved: 15, charged: 0 },
  proposal: null,
  links: [],
  resultTemplateId: null,
  result: null,
  preview: null,
  summary: null,
  startedAt: Date.now() - 42_000,
  endedAt: null,
  ...over,
});

const card = normalize(
  {
    formatVersion: 1,
    organizationName: 'Northside Climbing',
    description: 'Punch card',
    backgroundColor: 'rgb(20, 70, 50)',
    foregroundColor: 'rgb(255, 255, 255)',
    generic: { primaryFields: [{ key: 'p', label: 'Punch card', value: '3 / 10' }] },
  } as unknown as PassJson,
  { assets: {} },
) as unknown as Record<string, unknown>;

const reply = (route: Route, body: unknown) => route.fulfill({ json: body });

async function mock(page: Page, state: { status: AssistantStatus; run: AssistantRun }) {
  await page.route('**/api/v1/assistant/status*', (r) => reply(r, state.status));
  await page.route('**/api/v1/assistant/runs', (r) =>
    reply(r, { runId: 'run1', operationId: 'op1' }),
  );
  await page.route('**/api/v1/assistant/runs/run1', (r) => reply(r, state.run));
}

async function shoot(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  if (!DIR) return;
  // A spinner never finishes; the shot helper waits for every animation to end.
  await page.evaluate(() => {
    for (const a of document.getAnimations())
      if (a.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY) a.cancel();
  });
  mkdirSync(DIR, { recursive: true });
  for (const [width, height] of VIEWS) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await capture(page, `${DIR}/${name}-${width}-${scheme}.png`, height);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 900 });
}

const describePath = (orgId: string) => `/admin/o/${orgId}/templates/describe`;

async function begin(page: Page, orgId: string) {
  await page.goto(describePath(orgId));
  await page.getByRole('textbox', { name: 'Describe your pass' }).fill('Monthly gym membership');
  await page.getByRole('button', { name: 'Create pass' }).click();
}

test('entry points', async ({ page }) => {
  const { org } = readSeed();
  await mock(page, { status: status(), run: run() });
  await page.goto(`/admin/o/${org.id}/templates`);
  await expect(page.getByRole('link', { name: 'Describe it' })).toBeVisible();
  await shoot(page, 'a2-templates-list');
  await page.route('**/api/v1/templates?*', (r) => reply(r, { items: [], nextCursor: null }));
  await page.goto(`/admin/o/${org.id}/templates`);
  await expect(page.getByRole('link', { name: 'Describe it' }).first()).toBeVisible();
  await shoot(page, 'a1-templates-empty');
  await page.goto(`/admin/o/${org.id}/passes`);
  await expect(page.getByRole('link', { name: 'Describe it' }).first()).toBeVisible();
  await shoot(page, 'a4-passes-empty');
  await page.goto(`/admin/o/${org.id}/blueprints`);
  await expect(page.getByRole('link', { name: 'Describe it' })).toBeVisible();
  await shoot(page, 'a3-blueprints');
  await page.getByRole('link', { name: 'Describe it' }).click();
  await expect(page.getByRole('textbox', { name: 'Describe your pass' })).toBeVisible();
});

const DESCRIBE: [string, Partial<AssistantStatus> & { used?: number }, boolean][] = [
  ['b2-describe-blank', {}, false],
  ['b1-describe', {}, true],
  ['b3-out-of-credits', { used: 300 }, true],
  ['b6-credits-low', { used: 250 }, true],
  ['b7-platform-paused', { available: false, reason: 'budget_paused', paused: true }, true],
];
for (const [name, over, fill] of DESCRIBE) {
  test(name, async ({ page }) => {
    const { org } = readSeed();
    await mock(page, { status: status(over), run: run() });
    await page.goto(describePath(org.id));
    const box = page.getByRole('textbox', { name: 'Describe your pass' });
    if (fill) await box.fill('Monthly gym membership with a photo');
    await expect(page.getByRole('button', { name: 'Create pass' })).toBeVisible();
    await shoot(page, name);
  });
}

for (const [name, reason] of [
  ['b5-feature-off', 'platform_off'],
  ['b8-org-off', 'org_off'],
] as const) {
  test(name, async ({ page }) => {
    const { org } = readSeed();
    await mock(page, { status: status({ available: false, reason }), run: run() });
    await page.goto(describePath(org.id));
    await expect(page.getByText('The assistant is off')).toBeVisible();
    await shoot(page, name);
  });
}

test('c1 running, c2 stop confirm', async ({ page }) => {
  const { org } = readSeed();
  await mock(page, { status: status(), run: run({ preview: card }) });
  await begin(page, org.id);
  await expect(page.getByRole('list', { name: 'Building your pass' })).toBeVisible();
  await shoot(page, 'c1-running');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await shoot(page, 'c2-stop-confirm');
});

const OUTCOMES: [string, Partial<AssistantRun>, string][] = [
  ['c3-run-failed', { status: 'failed', phase: 'drafting' }, "Couldn't make the pass"],
  [
    'c4-capped',
    { status: 'capped', credits: { reserved: 15, charged: 15 } },
    'Stopped at its limit',
  ],
  ['c4-stopped', { status: 'cancelled', credits: { reserved: 15, charged: 4 } }, 'Stopped'],
  ['c4-refused', { status: 'refused' }, "Can't make that pass"],
  ['c4-killed', { status: 'killed' }, 'Run stopped'],
  ['c4-question', { status: 'question', interim: 'Which gym is this for?' }, 'Asks a question'],
  [
    'c4-links',
    {
      status: 'question',
      links: ['https://northside.example/join', 'tel:+12065550100'],
      credits: { reserved: 15, charged: 6 },
    },
    'Add these links?',
  ],
];
for (const [name, over, title] of OUTCOMES) {
  test(name, async ({ page }) => {
    const { org } = readSeed();
    await mock(page, { status: status(), run: run({ endedAt: Date.now(), ...over }) });
    await begin(page, org.id);
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await shoot(page, name);
  });
}

test('d1 result, d3 start over', async ({ page }) => {
  const { org, template } = readSeed();
  await mock(page, {
    status: status(),
    run: run({
      status: 'done',
      phase: 'ready',
      resultTemplateId: template.id,
      result: { templateId: template.id, testReleaseId: null, testPassId: null },
      preview: card,
      summary: [
        { label: 'Blueprint', value: 'Stamp card' },
        { label: 'Colours', value: 'Forest and lime' },
        { label: 'Stamps', value: '10' },
        { label: 'Fields', value: 'Name, Member since' },
      ],
      credits: { reserved: 15, charged: 14 },
      endedAt: Date.now(),
    }),
  });
  await begin(page, org.id);
  await expect(page.getByRole('button', { name: 'Use this' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check and create' })).toBeVisible();
  await page.waitForTimeout(500);
  await shoot(page, 'd1-result');
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await shoot(page, 'd3-start-over');
});
