import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { json, renderApp } from '../../lib/test-utils.tsx';
import { assistantKeys } from './api.ts';
import {
  member,
  ORG_ID,
  previewFixture,
  previewsHandler,
  runFixture,
  statusFixture,
  statusHandler,
  templatePreviewHandler,
} from './test-fixtures.ts';

async function start(current: { run: AssistantRun }) {
  const posted: Record<string, unknown>[] = [];
  const user = userEvent.setup();
  const utils = await renderApp(`/admin/o/${ORG_ID}/templates/describe`, {
    session: 'admin',
    memberships: [member()],
    handlers: {
      '/api/v1/assistant/status': statusHandler(statusFixture()),
      '/api/v1/assistant/runs': (_url, init) => {
        posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ runId: posted.length === 1 ? 'run1' : 'run2', operationId: 'op1' });
      },
      '/api/v1/assistant/runs/run1': () => json(current.run),
      '/api/v1/assistant/runs/run2': () => json(runFixture({ id: 'run2' })),
      '/api/v1/templates/tpl1/preview': templatePreviewHandler,
      '/api/v1/templates/previews': previewsHandler,
    },
  });
  await user.type(
    await screen.findByRole('textbox', { name: 'Describe your pass' }),
    'Gym membership',
  );
  await user.click(screen.getByRole('button', { name: 'Create pass' }));
  await screen.findByRole('list', { name: 'Building your pass' });
  return { ...utils, user, posted };
}

const push = (
  qc: { setQueryData: (k: readonly unknown[], v: unknown) => void },
  run: AssistantRun,
) => act(() => qc.setQueryData(assistantKeys.run('run1'), run));

describe('run fields', () => {
  it('shows the live preview card once the run has one', async () => {
    // The preview aside is a stage from 1024 px up.
    const real = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    onTestFinished(() => {
      window.matchMedia = real;
    });
    const { queryClient } = await start({ run: runFixture() });
    expect(screen.queryByRole('figure', { name: 'Preview' })).toBeNull();
    push(queryClient, runFixture({ phase: 'drafting', preview: previewFixture() }));
    expect((await screen.findAllByRole('figure', { name: 'Preview' })).length).toBeGreaterThan(0);
  });

  it('d1: the result lists the summary and links the Test pass by its id', async () => {
    const { queryClient } = await start({ run: runFixture() });
    push(
      queryClient,
      runFixture({
        status: 'done',
        phase: 'ready',
        resultTemplateId: 'tpl1',
        result: { templateId: 'tpl1', testReleaseId: 'rel1', testPassId: 'pass1' },
        preview: previewFixture(),
        summary: [
          { label: 'Blueprint', value: 'Stamp card' },
          { label: 'Stamps', value: '10' },
        ],
        credits: { reserved: 15, charged: 14 },
        endedAt: Date.now(),
      }),
    );
    const template = await screen.findByRole('region', { name: 'Template' });
    expect(within(template).getByText('Stamp card')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Look' })).getByText('Stamps'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Test pass' })).toHaveAttribute(
      'href',
      expect.stringContaining('/passes/pass1'),
    );
  });

  it('hides Open Test pass when the pass could not be made', async () => {
    const { queryClient } = await start({ run: runFixture() });
    push(
      queryClient,
      runFixture({
        status: 'done',
        resultTemplateId: 'tpl1',
        result: { templateId: 'tpl1', testReleaseId: null, testPassId: null },
        endedAt: Date.now(),
      }),
    );
    await screen.findByRole('heading', { name: 'Check and create' });
    expect(screen.queryByRole('link', { name: 'Open Test pass' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Release' })).toBeInTheDocument();
  });
});

describe('held links', () => {
  const held = () =>
    runFixture({
      status: 'question',
      links: ['https://example.com/join', 'tel:+15550100'],
      credits: { reserved: 15, charged: 6 },
    });

  it('lists the links and Add these links replies on the same thread', async () => {
    const { queryClient, user, posted } = await start({ run: runFixture() });
    push(queryClient, held());
    const links = await screen.findByRole('list', { name: 'Links to add' });
    expect(
      within(links)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['https://example.com/join', 'tel:+15550100']);
    await user.click(screen.getByRole('button', { name: 'Add these links' }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({
      threadId: 'th1',
      message: 'Add these links:\nhttps://example.com/join\ntel:+15550100',
    });
    expect(await screen.findByRole('list', { name: 'Building your pass' })).toBeInTheDocument();
  });

  it('a question with no links keeps the plain question', async () => {
    const { queryClient } = await start({ run: runFixture() });
    push(queryClient, runFixture({ status: 'question', interim: 'Which gym?' }));
    expect(await screen.findByText('Asks a question')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add these links' })).toBeNull();
  });
});
