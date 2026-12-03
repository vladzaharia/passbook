import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MY_APPROVALS_COPY as COPY } from '@/shared/copy/my-approvals.ts';
import { SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { json, renderApp } from '../lib/test-utils.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const row = (state: 'granted' | 'disowned') => ({
  id: 'ov1',
  summary: 'Set tier to Gold',
  device: 'Front door',
  requester: 'Dana',
  at: 1_800_000_000_000,
  state,
});

describe('Approval page from the receipt mail', () => {
  it('asks, disowns once confirmed and then shows Not me with no button', async () => {
    const user = userEvent.setup();
    let state: 'granted' | 'disowned' = 'granted';
    const posted = vi.fn();
    await renderApp('/account/approvals/ov1', {
      handlers: {
        '/api/v1/me/approvals/ov1': () => json(row(state)),
        '/api/v1/me/approvals/ov1/not-me': () => {
          posted();
          state = 'disowned';
          return json({ ok: true });
        },
      },
    });
    expect(await screen.findByText('Set tier to Gold')).toBeVisible();
    expect(screen.getByText(/Dana on Front door/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: SCAN_BADGE_COPY.notMe }));
    const dialog = await screen.findByRole('alertdialog');
    expect(posted).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: SCAN_BADGE_COPY.notMe }));
    expect(await screen.findAllByText(COPY.notMeDone)).not.toHaveLength(0);
    expect(posted).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(COPY.approvalState.disowned)).toBeVisible();
    expect(screen.queryByRole('button', { name: SCAN_BADGE_COPY.notMe })).toBeNull();
  });

  it('says so when the approval is not the holder own', async () => {
    await renderApp('/account/approvals/other', {
      handlers: {
        '/api/v1/me/approvals/other': () =>
          json({ type: 'about:blank', title: 'Not found', status: 404 }, 404),
      },
    });
    await waitFor(() => expect(screen.getByText(COPY.approvalsEmpty)).toBeInTheDocument());
    expect(screen.queryByText('Set tier to Gold')).toBeNull();
  });
});
