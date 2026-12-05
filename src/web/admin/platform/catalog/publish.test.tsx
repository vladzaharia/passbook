import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { dismissStepUp, pendingStepUp, stepUpState } from '@/web/lib/step-up.ts';
import { type FetchHandler, json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { BASE, detail, handlers, versionResponse } from './test-kit.ts';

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

const impact = (over: Record<string, unknown> = {}) => ({
  version: 2,
  raises: 0,
  holdHours: 24,
  changes: [],
  ...over,
});

const hold = (over: Record<string, unknown> = {}) => ({
  held: true,
  holdId: 'h1',
  version: 2,
  movePrices: 'none',
  noticeDays: 30,
  raises: ['templates'],
  scheduledFor: 1_800_000_000_000,
  createdAt: 1,
  cancelledAt: null,
  startedAt: null,
  ...over,
});

function setup(extra: Record<string, FetchHandler> = {}) {
  return {
    ...handlers,
    [`${BASE}/2/impact`]: () => json(impact()),
    [`${BASE}/2/publish-hold`]: () => problem(404, 'CATALOG_HOLD_NOT_FOUND', 'No hold.'),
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
        return json(
          run({ status: 'done', presetsDone: 8, finishedAt: 2, orgsMoved: 3, notices: 1 }),
        );
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('1 change')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Admit One' })).toBeInTheDocument();
    await next(user);
    await next(user);
    expect(screen.getByRole('radio', { name: /^Keep current prices/ })).toBeChecked();
    expect(screen.getByRole('spinbutton')).toHaveValue(30);
    await user.click(screen.getByRole('radio', { name: /^Move at next period/ }));
    await next(user);
    expect(screen.getAllByText('Move at next period').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Current subscriptions keep their prices until they change plan.'),
    ).toBeInTheDocument();
    expect(screen.getByText('30 days')).toBeInTheDocument();
    await user.click(publishBtn());
    await waitFor(() => expect(bodies).toEqual([{ movePrices: 'next_period', noticeDays: 30 }]));
    await waitFor(() => expect(polls).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    expect(await screen.findByText('Catalog published', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('3 organizations moved · 1 notice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByText('Quotes use it')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View catalog →' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.getByText('Published')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  }, 15000);

  it('opens the step-up dialog and keeps the dialog for another try', async () => {
    const user = await open({
      [`${BASE}/2/publish`]: () => problem(403, 'STEP_UP_REQUIRED', 'Sign in again.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByText('1 change');
    await next(user);
    await next(user);
    await next(user);
    await user.click(publishBtn());
    await waitFor(() => expect(pendingStepUp()).not.toBeNull());
    expect(stepUpState().label).toBe('Publishing the catalog');
    expect(stepUpState().retry?.label).toBe('Publish');
    expect(
      within(screen.getByRole('dialog', { hidden: true })).getByRole('button', {
        name: 'Publish',
        hidden: true,
      }),
    ).toBeEnabled();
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
    await screen.findByText('1 change');
    await next(user);
    await next(user);
    await next(user);
    await user.click(publishBtn());
    expect(await screen.findByRole('alert')).toHaveTextContent('changed elsewhere');
    const before = reads;
    await user.click(screen.getByRole('button', { name: 'Reload' }));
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
    expect(within(dialog).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

const NO_RUN = () => problem(404, 'CATALOG_RUN_NOT_FOUND', 'No publish run for this version.');

type User = ReturnType<typeof userEvent.setup>;

const openDialog = async (user: User) => {
  await user.click(await screen.findByRole('button', { name: 'Publish' }));
  const dialog = await screen.findByRole('dialog');
  await screen.findByText(/^\d+ changes?$/);
  return dialog;
};

const next = async (user: User) => {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Next' })).not.toHaveAttribute('aria-disabled'),
  );
  await user.click(screen.getByRole('button', { name: 'Next' }));
};

/** Opens the dialog and walks to Review. */
const toReview = async (user: User) => {
  await openDialog(user);
  await next(user);
  await next(user);
  await next(user);
  return screen.findByRole('dialog');
};

/** The finish button of the review step. */
const publishBtn = () => screen.getByRole('button', { name: 'Publish' });

describe('publish run', () => {
  it('goes to progress when a publish is already running', async () => {
    let polls = 0;
    const user = await open({
      [`${BASE}/2/publish`]: () => problem(409, 'CATALOG_PUBLISH_RUNNING', 'Already running.'),
      [`${BASE}/2/publish-status`]: () => {
        polls += 1;
        return json(run());
      },
    });
    await toReview(user);
    await user.click(publishBtn());
    expect((await screen.findAllByText('Moving Admit One')).length).toBeGreaterThan(0);
    expect(polls).toBeGreaterThan(0);
  });

  it('retries a failed run with the options it began with', async () => {
    const bodies: unknown[] = [];
    const user = await open({
      [`${BASE}/2/publish`]: (_u, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(
          bodies.length === 1
            ? run({ status: 'failed', errorCode: 'X' })
            : run({ status: 'done', presetsDone: 8, finishedAt: 2 }),
          202,
        );
      },
    });
    await toReview(user);
    await user.click(publishBtn());
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({ movePrices: 'none', noticeDays: 7 });
  });

  it('offers retry when the status read fails', async () => {
    let polls = 0;
    const user = await open({
      [`${BASE}/2/publish`]: () => problem(409, 'CATALOG_PUBLISH_RUNNING', 'Already running.'),
      [`${BASE}/2/publish-status`]: () => {
        polls += 1;
        return polls === 1 ? problem(500, 'internal', 'Broken.') : json(run());
      },
    });
    await toReview(user);
    await user.click(publishBtn());
    await user.click(await screen.findByRole('button', { name: /try again/i }));
    expect((await screen.findAllByText('Moving Admit One')).length).toBeGreaterThan(0);
  });

  it('refetches the catalog when a finished run is closed', async () => {
    let lists = 0;
    const user = await open({
      [BASE]: () => {
        lists += 1;
        return handlers[BASE]();
      },
      [`${BASE}/2/publish`]: () =>
        json(run({ status: 'done', presetsDone: 8, finishedAt: 2 }), 202),
    });
    await toReview(user);
    await user.click(publishBtn());
    const close = await screen.findByRole('button', { name: 'Done' });
    const before = lists;
    await user.click(close);
    await waitFor(() => expect(lists).toBeGreaterThan(before));
  });

  it('posts once on a double click', async () => {
    let posts = 0;
    const user = await open({
      [`${BASE}/2/publish`]: () => {
        posts += 1;
        return json(run({ status: 'done', presetsDone: 8, finishedAt: 2 }), 202);
      },
    });
    await toReview(user);
    await user.dblClick(publishBtn());
    await screen.findByRole('button', { name: 'Done' });
    expect(posts).toBe(1);
  });

  it('does not post when the draft changed since it opened, until the new diff is shown', async () => {
    let etag = '"v2"';
    let posts = 0;
    let diffs = 0;
    let release: (() => void) | undefined;
    const user = await open({
      [`${BASE}/2`]: () => json({ ...detail(2, 'draft', 12), etag }),
      [`${BASE}/2/diff`]: async () => {
        diffs += 1;
        if (diffs > 1) await new Promise<void>((r) => (release = r));
        return json(
          diffs > 1
            ? {
                ...diff,
                changes: [
                  ...diff.changes,
                  ...diff.changes.map((c) => ({ ...c, path: 'planValues.starter.domains' })),
                ],
              }
            : diff,
        );
      },
      [`${BASE}/2/publish`]: () => {
        posts += 1;
        return json(run(), 202);
      },
    });
    await toReview(user);
    etag = '"v3"';
    await user.click(publishBtn());
    expect(await screen.findByText('This draft changed. Review it again.')).toBeVisible();
    expect(screen.getByText('What changed')).toBeInTheDocument();
    expect(screen.queryByText('1 change')).toBeNull();
    const forward = screen.getByRole('button', { name: /^(Next|Review)$/ });
    expect(forward).toHaveAttribute('aria-disabled', 'true');
    await user.click(forward);
    expect(screen.getByText('What changed')).toBeInTheDocument();
    release?.();
    expect(await screen.findByText('2 changes')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^(Next|Review)$/ })).not.toHaveAttribute(
        'aria-disabled',
      ),
    );
    await user.click(screen.getByRole('button', { name: /^(Next|Review)$/ }));
    while (!screen.queryByRole('button', { name: 'Publish' })) await next(user);
    await user.click(publishBtn());
    await waitFor(() => expect(posts).toBe(1));
  });
});

describe('publish changes', () => {
  it('names a dotted key and shows a null limit as No limit', async () => {
    const user = await open({
      [`${BASE}/2/diff`]: () =>
        json({
          version: 2,
          against: 1,
          changes: [{ path: 'planValues.starter.ai.credits', before: 100, after: null }],
        }),
    });
    const dialog = await openDialog(user);
    const row = within(dialog).getByText(ENTITLEMENT_LABEL['ai.credits']).closest('li');
    expect(row).toHaveTextContent('100');
    expect(row).toHaveTextContent('No limit');
    expect(row).not.toHaveTextContent('none');
  });
});

describe('notice days', () => {
  it('stays empty while typing and blocks Publish outside 0 to 365', async () => {
    const user = await open();
    await openDialog(user);
    await next(user);
    await next(user);
    const field = screen.getByRole('spinbutton');
    const nextBtn = () => screen.getByRole('button', { name: 'Next' });
    await user.clear(field);
    expect(field).toHaveValue(null);
    expect(nextBtn()).toHaveAttribute('aria-disabled', 'true');
    await user.type(field, '400');
    expect(nextBtn()).toHaveAttribute('aria-disabled', 'true');
    await user.clear(field);
    await user.type(field, '0');
    expect(nextBtn()).not.toHaveAttribute('aria-disabled');
  });
});

describe('resume publish', () => {
  const published = (status: string) => ({
    [`${BASE}/1/publish-status`]: () => json(run({ version: 1, status, errorCode: 'X' })),
    [`${BASE}/1/publish`]: () => json(run({ version: 1, status: 'done', finishedAt: 2 }), 202),
  });

  it('shows Resume publish for a failed run and opens on its progress', async () => {
    const user = await open(published('failed'), '/admin/platform/catalog/1');
    await user.click(await screen.findByRole('button', { name: 'Resume publish' }));
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('shows Publishing while a run is going', async () => {
    const user = await open(published('running'), '/admin/platform/catalog/1');
    await user.click(await screen.findByRole('button', { name: 'Publishing…' }));
    expect((await screen.findAllByText('Moving Admit One')).length).toBeGreaterThan(0);
  });

  it("retries from the resume path with the failed run's own options", async () => {
    const bodies: unknown[] = [];
    const user = await open(
      {
        [`${BASE}/1/publish-status`]: () =>
          json(
            run({
              version: 1,
              status: 'failed',
              errorCode: 'X',
              movePrices: 'next_period',
              noticeDays: 45,
            }),
          ),
        [`${BASE}/1/publish`]: (_u, init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return json(run({ version: 1, status: 'done', finishedAt: 2 }), 202);
        },
      },
      '/admin/platform/catalog/1',
    );
    await user.click(await screen.findByRole('button', { name: 'Resume publish' }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(bodies).toEqual([{ movePrices: 'next_period', noticeDays: 45 }]));
  });

  it('shows nothing when the run is done or there was none', async () => {
    await open(published('done'), '/admin/platform/catalog/1');
    expect(screen.queryByRole('button', { name: /publish/i })).toBeNull();
  });

  it('shows nothing and no error when the version never ran', async () => {
    await open({ [`${BASE}/1/publish-status`]: NO_RUN }, '/admin/platform/catalog/1');
    expect(screen.queryByRole('button', { name: /publish/i })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('publish progress read', () => {
  it('shows the failed poll above the last progress and recovers on Retry', async () => {
    let polls = 0;
    const user = await open({
      [`${BASE}/2/publish`]: () => json(run(), 202),
      [`${BASE}/2/publish-status`]: () => {
        polls += 1;
        return polls === 2
          ? problem(500, 'internal', 'Broken.')
          : json(run({ presetsDone: polls }));
      },
    });
    await toReview(user);
    await user.click(publishBtn());
    const retry = await screen.findByRole('button', { name: /try again/i }, { timeout: 5000 });
    expect(screen.getAllByText('Moving Admit One').length).toBeGreaterThan(0);
    const stopped = polls;
    await new Promise((r) => setTimeout(r, 1500));
    expect(polls).toBe(stopped);
    await user.click(retry);
    await waitFor(() => expect(screen.queryByRole('button', { name: /try again/i })).toBeNull());
  }, 15000);
});

describe('closing the dialog', () => {
  it('starts clean when it opens again', async () => {
    const user = await open();
    await openDialog(user);
    await next(user);
    await next(user);
    await user.click(screen.getByRole('radio', { name: /^Move at next period/ }));
    const field = screen.getByRole('spinbutton');
    await user.clear(field);
    await user.type(field, '90');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDialog(user);
    expect(screen.getByText('What changed')).toBeInTheDocument();
    await next(user);
    await next(user);
    expect(screen.getByRole('radio', { name: /^Keep current prices/ })).toBeChecked();
    expect(screen.getByRole('spinbutton')).toHaveValue(30);
  });

  it('forgets a draft that changed elsewhere', async () => {
    const user = await open({
      [`${BASE}/2/publish`]: () => problem(409, 'CATALOG_NOT_DRAFT', 'Published.'),
    });
    await toReview(user);
    await user.click(publishBtn());
    await screen.findByText(/changed elsewhere/);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openDialog(user);
    expect(screen.queryByText(/changed elsewhere/)).toBeNull();
  });
});

describe('plan icons', () => {
  it("draws each plan's icon in the changes and the review", async () => {
    const user = await open({
      [`${BASE}/2/diff`]: () =>
        json({
          version: 2,
          against: 1,
          changes: [{ path: 'planValues.starter.templates', before: 10, after: 12 }],
        }),
    });
    const dialog = await openDialog(user);
    const head = within(dialog).getByRole('region', { name: 'Admit One' });
    expect(head.querySelector('[data-plan-icon="starter"]')).not.toBeNull();
    await next(user);
    await next(user);
    await next(user);
    expect(dialog.querySelector('[data-plan-icon="starter"]')).not.toBeNull();
  });
});

describe('publish hold', () => {
  const raising = impact({
    raises: 1,
    changes: [{ key: 'templates', preset: 'starter', kind: 'up', orgs: 3 }],
  });

  it('lists the impact per gate and says a raise applies after 24 h', async () => {
    const user = await open({ [`${BASE}/2/impact`]: () => json(raising) });
    const dialog = await openDialog(user);
    await next(user);
    expect(await within(dialog).findByText('Up, 3 organizations')).toBeInTheDocument();
    await next(user);
    await next(user);
    expect(screen.getByText('Applies after 24 h')).toBeInTheDocument();
  });

  it('shows the hold after a raising publish and cancels it', async () => {
    let cancelled = 0;
    const user = await open({
      [`${BASE}/2/impact`]: () => json(raising),
      [`${BASE}/2/publish`]: () => json(hold(), 202),
      [`${BASE}/2/publish/cancel`]: () => {
        cancelled += 1;
        return json(hold({ cancelledAt: 2 }));
      },
    });
    await toReview(user);
    await user.click(publishBtn());
    expect(await screen.findByText(/^Applies after 24 h, /)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel publish' }));
    await waitFor(() => expect(cancelled).toBe(1));
  });

  it('offers the cancel from the page while a hold is open', async () => {
    const user = await open({ [`${BASE}/2/publish-hold`]: () => json(hold()) });
    await user.click(await screen.findByRole('button', { name: 'Publish held' }));
    expect(await screen.findByRole('button', { name: 'Cancel publish' })).toBeInTheDocument();
  });

  it('names gates and plans, with the plan icon, never a raw key', async () => {
    const odd = impact({
      raises: 0,
      changes: [
        { key: 'scan_door', preset: 'starter', kind: 'on', orgs: 2 },
        { key: 'webhooks', preset: 'pro', kind: 'off', orgs: 1 },
      ],
    });
    const user = await open({ [`${BASE}/2/impact`]: () => json(odd) });
    const dialog = await openDialog(user);
    await next(user);
    expect(await within(dialog).findByText('Webhooks, Pro')).toBeInTheDocument();
    expect(within(dialog).getByText('Scan door, Admit One')).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/scan_door|, pro\b/);
    expect(dialog.querySelector('li [data-plan-icon="starter"]')).not.toBeNull();
  });

  it('lists a changed gate and holds the publish for it', async () => {
    const changed = impact({
      raises: 1,
      changes: [{ key: 'templates', preset: 'starter', kind: 'changed', orgs: 1 }],
    });
    const user = await open({ [`${BASE}/2/impact`]: () => json(changed) });
    const dialog = await openDialog(user);
    await next(user);
    expect(await within(dialog).findByText('Changed, 1 organization')).toBeInTheDocument();
  });

  it('stops on the impact step when the impact does not load', async () => {
    const user = await open({
      [`${BASE}/2/impact`]: () => problem(500, 'internal', 'Broken.'),
    });
    await openDialog(user);
    await next(user);
    expect(await screen.findByText('Could not load the impact.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('hides Publish while a hold is open', async () => {
    await open({ [`${BASE}/2/publish-hold`]: () => json(hold()) });
    await screen.findByRole('button', { name: 'Publish held' });
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });
});
