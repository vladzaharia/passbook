import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { type OrgCapability, OrgCapabilitySchema } from '@/shared/contracts/org-membership.ts';
import { AI_COPY } from '@/shared/copy/assistant.ts';
import { json, problem, renderApp } from '../../lib/test-utils.tsx';
import { templateDetail } from '../passes/test-fixtures.ts';
import {
  member,
  previewFixture,
  previewsHandler,
  runFixture,
  statusFixture,
  statusHandler,
  templatePreviewHandler,
} from './test-fixtures.ts';

const proposalRun = () =>
  runFixture({
    kind: 'modify',
    status: 'proposal',
    phase: 'ready',
    summary: [{ label: 'Goal', value: '10' }],
    preview: previewFixture(),
    proposal: {
      kind: 'template',
      templateId: 'tpl1',
      baseVersion: 'a1b2c3d4e5f6a7b8',
      ops: [{ op: 'stamps-goal', goal: 10 }],
    } as never,
  });

async function open(
  caps?: OrgCapability[],
  extra: Record<string, () => Response> = {},
  run = proposalRun(),
) {
  const posts: string[] = [];
  const user = userEvent.setup();
  await renderApp('/admin/templates/tpl1', {
    session: 'admin',
    memberships: [member(caps)],
    selectedOrg: 'org1',
    handlers: {
      '/api/v1/templates/tpl1': () => json(templateDetail({ headVersion: 'ffeeddccbbaa9988' })),
      '/api/v1/templates/tpl1/preview': templatePreviewHandler,
      '/api/v1/templates/previews': previewsHandler,
      '/api/v1/assistant/status': statusHandler(statusFixture()),
      '/api/v1/assistant/runs': () => {
        posts.push('start');
        return json({ runId: 'run1', operationId: 'op1' });
      },
      '/api/v1/assistant/runs/run1': () => json(run),
      '/api/v1/assistant/runs/run1/apply': () => {
        posts.push('apply');
        return json({ templateId: 'tpl1', version: 'ffeeddccbbaa9988' });
      },
      ...extra,
    },
  });
  return { user, posts };
}

describe('Change it on a template', () => {
  it('is hidden without templates:author', async () => {
    await open(OrgCapabilitySchema.options.filter((c) => c !== 'templates:author'));
    await screen.findAllByText('Copper card');
    expect(screen.queryByRole('button', { name: 'Change it' })).toBeNull();
  });

  it('shows the privacy line', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('ai-privacy')).toHaveTextContent(AI_COPY.privacy);
  });

  it('asks, compares and applies', async () => {
    const { user, posts } = await open();
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    const change = within(dialog).getByRole('button', { name: 'Change' });
    expect(change).toHaveAttribute('aria-disabled', 'true');
    await user.type(within(dialog).getByRole('textbox'), 'Make the goal 10');
    await user.click(change);
    await waitFor(() => expect(posts).toContain('start'));
    await user.click(await within(dialog).findByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(posts).toContain('apply'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when the template changed meanwhile', async () => {
    const { user } = await open(undefined, {
      '/api/v1/assistant/runs/run1/apply': () =>
        problem(409, 'AI_PROPOSAL_STALE', 'The template changed.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Make the goal 10');
    await user.click(within(dialog).getByRole('button', { name: 'Change' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Apply' }));
    expect(await within(dialog).findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Apply' })).toBeNull();
  });

  it('lists versions with Restore on the older ones', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('tab', { name: 'History' }));
    const list = await within(dialog).findByRole('list', { name: 'Versions' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByRole('button', { name: /Restore/ })).toHaveLength(1);
  });

  it('shows the prompt, credits and a Restored mark in History', async () => {
    const { user } = await open(undefined, {
      '/api/v1/assistant/templates/tpl1/history': () =>
        json({
          headVersion: 'ffeeddccbbaa9988',
          versions: [
            {
              version: 'ffeeddccbbaa9988',
              runId: 'run9',
              prompt: 'Make it navy',
              credits: 4,
              restored: true,
              appliedAt: 1_700_000_000_000,
            },
          ],
        }),
    });
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('tab', { name: 'History' }));
    expect(await within(dialog).findByText('Make it navy')).toBeInTheDocument();
    expect(within(dialog).getByText(/4 credits/)).toBeInTheDocument();
    expect(within(dialog).getByText('Restored')).toBeInTheDocument();
  });
});
