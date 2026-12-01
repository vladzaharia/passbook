import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissStepUp, pendingStepUp } from '@/web/lib/step-up.ts';
import { type FetchHandler, json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { BASE, handlers, versionResponse } from './test-kit.ts';

const run = (over: Record<string, unknown> = {}) => ({
  runId: 'r1',
  version: 2,
  kind: 'publish',
  status: 'running',
  movePrices: 'none',
  noticeDays: 7,
  presetsTotal: 8,
  presetsDone: 3,
  current: 'Admit One',
  orgsMoved: 0,
  notices: 0,
  errorCode: null,
  startedAt: 1,
  finishedAt: null,
  ...over,
});

const valid = (violations: unknown[] = []) => ({
  version: 2,
  valid: violations.length === 0,
  violations,
});

const diff = {
  version: 2,
  against: 1,
  changes: [{ path: 'planValues.starter.templates', before: 10, after: 12 }],
};

function setup(extra: Record<string, FetchHandler> = {}) {
  return {
    ...handlers,
    [`${BASE}/2/validate`]: () => json(valid()),
    [`${BASE}/2/diff`]: () => json(diff),
    ...extra,
  };
}

async function open(extra: Record<string, FetchHandler> = {}, path = '/admin/platform/catalog/2') {
  await renderApp(path, { session: 'admin', handlers: setup(extra) });
  await screen.findByRole('grid', { name: 'Features by plan' });
  return userEvent.setup();
}

afterEach(() => {
  dismissStepUp();
  vi.restoreAllMocks();
});

describe('publish button', () => {
  it('is absent on a published version', async () => {
    await open({}, '/admin/platform/catalog/1');
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('is disabled with unsaved edits', async () => {
    const user = await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled());
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    await user.click(screen.getByRole('button', { name: /^Templates, Admit One:/ }));
    const field = await screen.findByRole('spinbutton');
    await user.clear(field);
    await user.type(field, '20{Enter}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled());
  });

  it('is disabled while the draft has an error', async () => {
    await open({
      [`${BASE}/2/validate`]: () =>
        json(valid([{ rule: 'r', severity: 'error', message: 'Broken rule.' }])),
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled());
  });
});

describe('publish dialog', () => {
  it('lists the changes by plan, sends the options and shows progress to done', async () => {
    const bodies: unknown[] = [];
    let polls = 0;
    let published = false;
    const user = await open({
      [`${BASE}/2`]: () => versionResponse(2, published ? 'published' : 'draft', 12),
      [`${BASE}/2/publish`]: (_u, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(run(), 202);
      },
      [`${BASE}/2/publish-status`]: () => {
        polls += 1;
        if (polls < 2) return json(run());
        published = true;
        return json(run({ status: 'done', presetsDone: 8, finishedAt: 2 }));
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('1 change')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Admit One' })).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'Keep current prices' })).toBeChecked();
    expect(within(dialog).getByRole('spinbutton')).toHaveValue(30);
    await user.click(within(dialog).getByRole('radio', { name: 'Move at next period' }));
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(bodies).toEqual([{ movePrices: 'next_period', noticeDays: 30 }]));
    await waitFor(() => expect(polls).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    await user.click(
      await within(dialog).findByRole('button', { name: 'Close' }, { timeout: 5000 }),
    );
    await waitFor(() => expect(screen.getByText('Published')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  }, 15000);

  it('opens the step-up dialog and keeps the dialog for another try', async () => {
    const user = await open({
      [`${BASE}/2/publish`]: () => problem(403, 'STEP_UP_REQUIRED', 'Sign in again.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    await screen.findByText('1 change');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(pendingStepUp()).not.toBeNull());
    expect(within(dialog).getByRole('button', { name: 'Publish', hidden: true })).toBeEnabled();
  });

  it('says the draft changed elsewhere and reloads', async () => {
    let reads = 0;
    const user = await open({
      [`${BASE}/2`]: () => {
        reads += 1;
        return versionResponse(2, 'draft', 12);
      },
      [`${BASE}/2/publish`]: () =>
        problem(409, 'CATALOG_NOT_DRAFT', 'This version is already published.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    await screen.findByText('1 change');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('changed elsewhere');
    const before = reads;
    await user.click(within(dialog).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(reads).toBeGreaterThan(before));
  });

  it('blocks the publish when validation finds an error on open', async () => {
    let calls = 0;
    const user = await open({
      [`${BASE}/2/validate`]: () => {
        calls += 1;
        return json(
          calls === 1
            ? valid()
            : valid([{ rule: 'r', severity: 'error', message: 'Broken rule.' }]),
        );
      },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Broken rule.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toBeDisabled();
  });
});
