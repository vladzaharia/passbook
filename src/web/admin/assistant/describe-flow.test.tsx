import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { AssistantStatus } from '@/shared/contracts/assistant.ts';
import { AI_COPY } from '@/shared/copy/assistant.ts';
import { json, renderApp } from '../../lib/test-utils.tsx';
import { member, ORG_ID, runFixture, statusFixture, statusHandler } from './test-fixtures.ts';

const posts: unknown[] = [];

async function open(status: AssistantStatus) {
  posts.length = 0;
  const utils = await renderApp(`/admin/o/${ORG_ID}/templates/describe`, {
    session: 'admin',
    memberships: [member()],
    handlers: {
      '/api/v1/assistant/status': statusHandler(status),
      '/api/v1/assistant/runs': (_url, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return json({ runId: 'run1', operationId: 'op1' });
      },
      '/api/v1/assistant/runs/run1': () => json(runFixture()),
    },
  });
  await screen.findByRole('heading', { name: 'Describe the pass' });
  return utils;
}

const create = () => screen.getByRole('button', { name: 'Create pass' });

describe('Describe step', () => {
  it('shows the privacy line', async () => {
    await open(statusFixture());
    expect(screen.getByTestId('ai-privacy')).toHaveTextContent(AI_COPY.privacy);
  });

  it('keeps Create disabled until there is text, then starts a run', async () => {
    const user = userEvent.setup();
    await open(statusFixture());
    expect(create()).toHaveAttribute('aria-disabled', 'true');
    await user.click(create());
    expect(posts).toHaveLength(0);

    await user.type(screen.getByRole('textbox', { name: 'Describe the pass' }), '  Gym card ');
    expect(create()).not.toHaveAttribute('aria-disabled');
    await user.click(create());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      orgId: ORG_ID,
      target: { kind: 'new' },
      message: 'Gym card',
    });
    expect(await screen.findByRole('list', { name: 'Building your pass' })).toBeInTheDocument();
  });

  it('fills the box from an example', async () => {
    const user = userEvent.setup();
    await open(statusFixture());
    await user.click(screen.getByRole('button', { name: '10-visit punch card' }));
    expect(screen.getByRole('textbox', { name: 'Describe the pass' })).toHaveValue(
      '10-visit punch card',
    );
    expect(create()).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('undoes an example that replaced typed text, and arrow keys change nothing', async () => {
    const user = userEvent.setup();
    await open(statusFixture());
    const box = screen.getByRole('textbox', { name: 'Describe the pass' });
    await user.type(box, 'My own words');
    await user.click(screen.getByRole('button', { name: 'Monthly gym membership' }));
    expect(box).toHaveValue('Monthly gym membership');
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(box).toHaveValue('Monthly gym membership');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(box).toHaveValue('My own words');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('b3: out of credits says so, offers Upgrade and blueprints, and blocks Create', async () => {
    const user = userEvent.setup();
    await open(statusFixture({ used: 300, limit: 300 }));
    expect(screen.getByText(/Out of credits until/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upgrade' })).toHaveAttribute(
      'href',
      expect.stringContaining('/plan'),
    );
    expect(screen.getByRole('link', { name: 'Start from blueprint' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Examples' })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Describe the pass' }), 'x');
    expect(create()).toHaveAttribute('aria-disabled', 'true');
    await user.click(create());
    expect(posts).toHaveLength(0);
  });

  it('b6: low credits warn but still allow Create', async () => {
    const user = userEvent.setup();
    await open(statusFixture({ used: 250, limit: 300 }));
    expect(screen.getByText(/50 credits left until/)).toBeInTheDocument();
    expect(screen.getByText('About 15 credits · 50 left')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Describe the pass' }), 'x');
    expect(create()).not.toHaveAttribute('aria-disabled');
  });

  it('b7: a paused platform explains and blocks Create', async () => {
    const user = userEvent.setup();
    await open(statusFixture({ available: false, reason: 'budget_paused', paused: true }));
    expect(screen.getByText(/Assistant is paused until/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Upgrade' })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Describe the pass' }), 'x');
    expect(create()).toHaveAttribute('aria-disabled', 'true');
  });

  it('b5/b8: an assistant that is off shows the off state, not the form', async () => {
    posts.length = 0;
    await renderApp(`/admin/o/${ORG_ID}/templates/describe`, {
      session: 'admin',
      memberships: [member()],
      handlers: {
        '/api/v1/assistant/status': statusHandler(
          statusFixture({ available: false, reason: 'org_off' }),
        ),
      },
    });
    expect(await screen.findByText('The assistant is off')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pass' })).toBeNull();
  });
});
