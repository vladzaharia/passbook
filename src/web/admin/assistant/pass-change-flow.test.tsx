import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { type OrgCapability, OrgCapabilitySchema } from '@/shared/contracts/org-membership.ts';
import { AI_COPY } from '@/shared/copy/assistant.ts';
import { resetModeForTests, setMode } from '../../lib/mode.ts';
import { json, problem, renderApp } from '../../lib/test-utils.tsx';
import {
  passDetail,
  passSummary,
  templateDetail,
  templateSummary,
} from '../passes/test-fixtures.ts';
import { member, runFixture, statusFixture, statusHandler } from './test-fixtures.ts';

const proposalRun = () =>
  runFixture({
    kind: 'modify',
    status: 'proposal',
    phase: 'ready',
    credits: { reserved: 5, charged: 4 },
    proposal: {
      kind: 'pass',
      passId: 'p1',
      baseRevision: 3,
      changes: [{ field: 'expires', before: 'Dec 31, 2026', after: 'Jan 31, 2027' }],
    },
  });

async function open(
  over: {
    caps?: OrgCapability[];
    mode?: 'test' | 'live';
    extra?: Record<string, () => Response>;
  } = {},
) {
  const posts: string[] = [];
  const user = userEvent.setup();
  setMode(over.mode ?? 'test');
  await renderApp('/admin/passes/p1', {
    session: 'admin',
    memberships: [member(over.caps)],
    selectedOrg: 'org1',
    handlers: {
      '/api/v1/passes': () => json({ items: [passSummary()], nextCursor: null }),
      '/api/v1/passes/p1': () => json(passDetail({ mode: over.mode ?? 'test' })),
      '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
      '/api/v1/templates/tpl1': () => json(templateDetail()),
      '/api/v1/assistant/status': statusHandler(statusFixture()),
      '/api/v1/assistant/runs': () => {
        posts.push('start');
        return json({ runId: 'run1', operationId: 'op1' });
      },
      '/api/v1/assistant/runs/run1': () => json(proposalRun()),
      '/api/v1/assistant/runs/run1/apply': () => {
        posts.push('apply');
        return json({ passId: 'p1', revision: 4 });
      },
      ...over.extra,
    },
  });
  return { user, posts };
}

afterEach(() => resetModeForTests());

describe('Change it on a pass', () => {
  it('is hidden without passes:operate', async () => {
    await open({ caps: OrgCapabilitySchema.options.filter((c) => c !== 'passes:operate') });
    await screen.findAllByText('Sam Jones');
    expect(screen.queryByRole('button', { name: 'Change it' })).toBeNull();
  });

  it('never shows on a Live pass', async () => {
    await open({ mode: 'live' });
    await screen.findAllByText('Sam Jones');
    expect(screen.queryByRole('button', { name: 'Change it' })).toBeNull();
  });

  it('shows the privacy line', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('ai-privacy')).toHaveTextContent(AI_COPY.privacy);
  });

  it('asks, shows field changes and applies', async () => {
    const { user, posts } = await open();
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Extend by a month');
    await user.click(within(dialog).getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(posts).toContain('start'));
    expect(await within(dialog).findByText('Jan 31, 2027')).toBeInTheDocument();
    expect(within(dialog).getByText('Dec 31, 2026')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(posts).toContain('apply'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers Start over when the pass changed meanwhile', async () => {
    const { user } = await open({
      extra: {
        '/api/v1/assistant/runs/run1/apply': () =>
          problem(409, 'AI_PROPOSAL_STALE', 'The pass changed.'),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Extend by a month');
    await user.click(within(dialog).getByRole('button', { name: 'Change' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Apply' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Start over' }));
    expect(within(dialog).getByRole('textbox')).toHaveValue('Extend by a month');
  });

  it('never calls threads or images for a member with only passes:operate', async () => {
    const stray: string[] = [];
    const track = (name: string) => () => {
      stray.push(name);
      return problem(403, 'FORBIDDEN', 'You cannot do this.');
    };
    const { user, posts } = await open({
      caps: ['passes:read', 'passes:operate'],
      extra: {
        '/api/v1/assistant/threads': track('threads'),
        '/api/v1/assistant/images': track('images'),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Change it' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Extend by a month');
    await user.click(within(dialog).getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(posts).toContain('start'));
    expect(await within(dialog).findByText('Jan 31, 2027')).toBeInTheDocument();
    expect(stray).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
