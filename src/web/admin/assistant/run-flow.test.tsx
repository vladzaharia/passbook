import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { json, renderApp } from '../../lib/test-utils.tsx';
import { assistantKeys } from './api.ts';
import {
  member,
  ORG_ID,
  previewsHandler,
  runFixture,
  statusFixture,
  statusHandler,
  templatePreviewHandler,
} from './test-fixtures.ts';

/** Starts a run from the Describe step; `current` is what each poll answers. */
async function start(current: { run: AssistantRun }, extra: Record<string, () => Response> = {}) {
  const calls: string[] = [];
  const user = userEvent.setup();
  const utils = await renderApp(`/admin/o/${ORG_ID}/templates/describe`, {
    session: 'admin',
    memberships: [member()],
    handlers: {
      '/api/v1/assistant/status': statusHandler(statusFixture()),
      '/api/v1/assistant/runs': () => json({ runId: 'run1', operationId: 'op1' }),
      '/api/v1/assistant/runs/run1': () => json(current.run),
      '/api/v1/assistant/runs/run1/cancel': () => {
        calls.push('cancel');
        return json(runFixture({ status: 'cancelled', credits: { reserved: 15, charged: 4 } }));
      },
      '/api/v1/templates/tpl1': () => json({ id: 'tpl1' }),
      '/api/v1/templates/tpl1/preview': templatePreviewHandler,
      '/api/v1/templates/previews': previewsHandler,
      ...extra,
    },
  });
  await user.type(
    await screen.findByRole('textbox', { name: 'Describe your pass' }),
    'Gym membership',
  );
  await user.click(screen.getByRole('button', { name: 'Create pass' }));
  await screen.findByRole('list', { name: 'Building your pass' });
  return { ...utils, user, calls };
}

const push = (
  qc: { setQueryData: (k: readonly unknown[], v: unknown) => void },
  run: AssistantRun,
) => act(() => qc.setQueryData(assistantKeys.run('run1'), run));

describe('running', () => {
  it('advances the phases from polled run data', async () => {
    const current = { run: runFixture({ phase: 'reading' }) };
    const { queryClient } = await start(current);
    const list = screen.getByRole('list', { name: 'Building your pass' });
    expect(within(list).getByText('Reading').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText(/Step 1 of 6/)).toBeInTheDocument();

    push(
      queryClient,
      runFixture({ phase: 'drafting', phaseDetail: 'Membership', interim: 'Laying it out' }),
    );
    await waitFor(() => expect(screen.getByText(/Step 3 of 6/)).toBeInTheDocument());
    expect(within(list).getByText('Drafting').closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(within(list).getByText('Reading').closest('li')).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Laying it out')).toBeInTheDocument();
  });

  it('Stop opens the confirm; Keep building leaves the run going', async () => {
    const { user, calls } = await start({ run: runFixture() });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Stop this run?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep building' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(calls).toEqual([]);
    expect(screen.getByRole('list', { name: 'Building your pass' })).toBeInTheDocument();
  });

  it('Stop run cancels and shows the stopped outcome', async () => {
    const { user, calls } = await start({ run: runFixture() });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Stop run' }));
    expect(await screen.findByText('Stopped')).toBeInTheDocument();
    expect(screen.getByText('4 credits used. Nothing was saved.')).toBeInTheDocument();
    expect(calls).toEqual(['cancel']);
  });
});

describe('outcomes', () => {
  it('c3: a failed run shows details, Try again and Edit description', async () => {
    const { queryClient, user } = await start({ run: runFixture() });
    push(queryClient, runFixture({ status: 'failed', phase: 'drafting', endedAt: Date.now() }));
    expect(await screen.findByText("Couldn't make the pass")).toBeInTheDocument();
    expect(screen.getByText('Nothing was saved. No credits used.')).toBeInTheDocument();
    expect(screen.getByText('run1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit description' }));
    expect(await screen.findByRole('heading', { name: 'Describe your pass' })).toBeInTheDocument();
  });

  it('c4: capped, refused, killed and question each offer their own way on', async () => {
    const { queryClient } = await start({ run: runFixture() });
    push(queryClient, runFixture({ status: 'capped', credits: { reserved: 15, charged: 15 } }));
    expect(await screen.findByText('Stopped at its limit')).toBeInTheDocument();
    expect(
      screen.getByText("It used 15 credits and didn't finish. Nothing was saved."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    push(queryClient, runFixture({ status: 'refused' }));
    expect(await screen.findByText("Can't make that pass")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit description' })).toBeInTheDocument();

    push(queryClient, runFixture({ status: 'killed' }));
    expect(await screen.findByText('Run stopped')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start from blueprint' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit description' })).toBeNull();

    push(queryClient, runFixture({ status: 'question', interim: 'Which gym?' }));
    expect(await screen.findByText('Asks a question')).toBeInTheDocument();
    expect(screen.getByText('Which gym?')).toBeInTheDocument();
  });
});

describe('result', () => {
  const done = () =>
    runFixture({
      status: 'done',
      phase: 'ready',
      resultTemplateId: 'tpl1',
      result: { templateId: 'tpl1', testReleaseId: 'rel1', testPassId: 'pass1' },
      credits: { reserved: 15, charged: 14 },
      endedAt: Date.now(),
    });

  it('d1: shows the pass, what it cost, and the Test links without empty rows', async () => {
    const { queryClient } = await start({ run: runFixture() });
    push(queryClient, done());
    expect(await screen.findByRole('heading', { name: 'Check and create' })).toBeInTheDocument();
    expect(screen.getByText('14 credits used. 260 left.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Build/ })).toHaveTextContent('14 credits');
    expect(
      within(screen.getByRole('region', { name: 'Template' })).getByText('Made in Test'),
    ).toBeVisible();
    expect(screen.getByText('Front')).toBeInTheDocument();
    expect(screen.getByText('Back')).toBeInTheDocument();
    expect(screen.getByText('Made in Test')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Test pass' })).toHaveAttribute(
      'href',
      expect.stringContaining('/passes/pass1'),
    );
    expect(screen.getByRole('link', { name: 'Release' })).toHaveAttribute(
      'href',
      expect.stringContaining('/templates/tpl1'),
    );
    expect(screen.getByRole('button', { name: 'Use this' })).toBeInTheDocument();
  });

  it('d3: Start over asks first; Keep it leaves the template, Start over deletes it', async () => {
    const deleted: string[] = [];
    const { queryClient, user } = await start(
      { run: runFixture() },
      {
        '/api/v1/templates/tpl1': () => {
          deleted.push('tpl1');
          return json({ ok: true });
        },
      },
    );
    push(queryClient, done());
    await screen.findByRole('heading', { name: 'Check and create' });
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    let dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Start over?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(deleted).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Start over' }));
    dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
    expect(await screen.findByRole('heading', { name: 'Describe your pass' })).toBeInTheDocument();
    expect(deleted).toEqual(['tpl1']);
  });
});
