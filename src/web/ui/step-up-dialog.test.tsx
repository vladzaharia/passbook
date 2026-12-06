import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { api } from '../lib/api.ts';
import { dismissStepUp } from '../lib/step-up.ts';
import { stepUpExit } from '../lib/step-up-exit.ts';
import { json, problem, renderApp } from '../lib/test-utils.tsx';

const STALE = () =>
  new Response(
    JSON.stringify({
      type: 'about:blank#STEP_UP_REQUIRED',
      title: 'STEP_UP_REQUIRED',
      status: 403,
      code: 'STEP_UP_REQUIRED',
      detail: 'Sign in again to confirm it is you.',
      signInUrl: '/auth/oidc/start?prompt=login&max_age=0&next=%2Fadmin',
    }),
    { status: 403, headers: { 'content-type': 'application/problem+json' } },
  );

// Blocked window: the dialog falls back to the full-page sign-in.
beforeEach(() => {
  vi.spyOn(window, 'open').mockReturnValue(null);
});

afterEach(() => {
  dismissStepUp();
  vi.restoreAllMocks();
});

describe('step-up dialog', () => {
  it('asks to confirm, round-trips to the same page and does not replay the action', async () => {
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
    let calls = 0;
    const { fetchMock } = await renderApp('/account', {
      handlers: {
        '/api/v1/me/emails': () => json({ items: [] }),
        '/api/v1/me/sessions': () => json({ items: [] }),
        '/api/v1/api-keys': () => {
          calls += 1;
          return STALE();
        },
      },
    });
    await act(async () => {
      await api.post('/api/v1/api-keys', z.unknown(), { name: 'k' }).catch(() => {});
    });
    expect(
      await screen.findByRole('alertdialog', { name: "Confirm it's you" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Polaris ID' }));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    const href = new URL(String(go.mock.calls[0]?.[0]), 'http://localhost');
    expect(href.pathname).toBe('/auth/oidc/start');
    expect(href.searchParams.get('prompt')).toBe('login');
    expect(href.searchParams.get('max_age')).toBe('0');
    expect(href.searchParams.get('next')).toBe('/');
    // The refused call is not repeated.
    expect(calls).toBe(1);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/api-keys'))).toHaveLength(1);
  });

  it('shows one message: the screen toast for the same refusal is dropped', async () => {
    const { toast } = await import('./toaster.tsx');
    const { ApiError } = await import('../lib/errors.ts');
    await renderApp('/account', {
      handlers: {
        '/api/v1/me/emails': () => json({ items: [] }),
        '/api/v1/me/sessions': () => json({ items: [] }),
      },
    });
    await act(async () => {
      toast.error(new ApiError({ status: 403, code: 'STEP_UP_REQUIRED' }), 'Could not close');
    });
    expect(screen.queryByText('Could not close')).toBeNull();
    await act(async () => {
      toast.error(new ApiError({ status: 403, code: 'FORBIDDEN' }), 'Could not rename');
    });
    expect(await screen.findByText('Could not rename')).toBeInTheDocument();
  });

  it('stays closed for other refusals', async () => {
    await renderApp('/account', {
      handlers: {
        '/api/v1/me/emails': () => json({ items: [] }),
        '/api/v1/me/sessions': () => json({ items: [] }),
        '/api/v1/api-keys': () => problem(403, 'FORBIDDEN', 'No.'),
      },
    });
    await act(async () => {
      await api.post('/api/v1/api-keys', z.unknown(), { name: 'k' }).catch(() => {});
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('step-up states', () => {
  const open = async (
    request?: Parameters<typeof import('../lib/step-up.ts').requestStepUp>[0],
  ) => {
    const store = await import('../lib/step-up.ts');
    const { render } = await import('@testing-library/react');
    const { StepUpDialog } = await import('./step-up-dialog.tsx');
    render(<StepUpDialog />);
    act(() => store.requestStepUp(request ?? '/auth/oidc/start?prompt=login&max_age=0'));
    await screen.findByRole('alertdialog');
    return store;
  };
  const buttons = () => screen.getAllByRole('button').map((b) => b.textContent);

  it('asks with Cancel and Continue, the primary focused, and names the action when given', async () => {
    await open({ signInUrl: '/auth/oidc/start', label: 'Rotating the token' });
    expect(screen.getByRole('alertdialog', { name: "Confirm it's you" })).toBeInTheDocument();
    expect(screen.getByText('This needs a recent sign-in.')).toBeInTheDocument();
    expect(screen.getByText('Rotating the token')).toBeInTheDocument();
    expect(buttons()).toEqual(['Cancel', 'Continue with Polaris ID']);
    expect(screen.getByRole('button', { name: 'Continue with Polaris ID' })).toHaveFocus();
    expect(
      document.querySelector('[data-step-up="asked"] .scene .wl-buddy[data-prop]'),
    ).not.toBeNull();
  });

  it('puts the title in the band beside the buddy, not in the body', async () => {
    await open();
    const title = screen.getByRole('heading', { name: "Confirm it's you" });
    expect(title.closest('.band')).not.toBeNull();
    expect(title.closest('.body')).toBeNull();
  });

  it('keeps the buddy still under reduced motion', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      const store = await open();
      for (const phase of ['asked', 'waiting', 'confirmed', 'failed'] as const) {
        act(() => store.setStepUpPhase(phase));
        const buddy = document.querySelector('.scene .wl-buddy');
        expect(buddy).not.toBeNull();
        expect(buddy).not.toHaveAttribute('data-run');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the generic line without a label and Continue for break-glass', async () => {
    await open('/auth/breakglass?next=%2Fadmin');
    expect(screen.getByText('This needs a recent sign-in.')).toBeInTheDocument();
    expect(buttons()).toEqual(['Cancel', 'Continue']);
  });

  it('shows each state with its title, line and the same two slots', async () => {
    const store = await open();
    const rows = [
      ['waiting', "Confirm it's you", 'Finish in the Polaris ID window.', 'Open again', 'Cancel'],
      ['confirmed', 'Confirmed', 'You can continue.', 'Done', 'Close'],
      [
        'not_confirmed',
        'Not confirmed',
        "Polaris ID didn't ask you to sign in again.",
        'Try again',
        'Cancel',
      ],
      [
        'wrong_account',
        'Different account',
        "Use the Polaris ID account you're signed in with.",
        'Try again',
        'Cancel',
      ],
      [
        'failed',
        "Couldn't check",
        "Couldn't check your sign-in. Try again.",
        'Try again',
        'Cancel',
      ],
    ] as const;
    for (const [phase, title, line, primary, secondary] of rows) {
      act(() => store.setStepUpPhase(phase));
      expect(screen.getByRole('alertdialog', { name: title })).toBeInTheDocument();
      expect(screen.getByText(line)).toBeInTheDocument();
      expect(buttons()).toEqual([secondary, primary]);
      // Confirmed arrives in the background: Close has focus, never the retry.
      expect(
        screen.getByRole('button', { name: phase === 'confirmed' ? secondary : primary }),
      ).toHaveFocus();
    }
  });

  it('Try again and Open again start another sign-in', async () => {
    const store = await open();
    const go = vi.spyOn(stepUpExit, 'go').mockImplementation(() => {});
    act(() => store.setStepUpPhase('failed'));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('runs the caller retry once on the Confirmed primary, never on confirming', async () => {
    const run = vi.fn();
    const store = await open({ signInUrl: '', retry: { label: 'Send invite', run } });
    act(() => store.setStepUpPhase('confirmed'));
    expect(run).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('focuses Close, not the retry, when Confirmed arrives', async () => {
    const store = await open({ signInUrl: '', retry: { label: 'Send invite', run: vi.fn() } });
    act(() => store.setStepUpPhase('confirmed'));
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  it('Done closes a Confirmed with no retry', async () => {
    const store = await open();
    act(() => store.setStepUpPhase('confirmed'));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Esc and Cancel dismiss in any state', async () => {
    const store = await open();
    act(() => store.setStepUpPhase('waiting'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => store.requestStepUp('/auth/oidc/start'));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('is a bottom sheet under 640 px and a centred dialog from there', async () => {
    await open();
    const cls = screen.getByRole('alertdialog').className;
    expect(cls).toContain('max-sm:bottom-0');
    expect(cls).toContain('sm:max-w-sm');
  });
});
