import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import {
  dismissStepUp,
  ELEVATION_WINDOW_MS,
  requestStepUp,
  setStepUpPhase,
  setStepUpSession,
} from '../lib/step-up.ts';
import { StepUpDialog } from './step-up-dialog.tsx';

afterEach(dismissStepUp);

describe('step-up dialog size', () => {
  it('stays a bottom sheet at every width with size="sheet"', async () => {
    render(<StepUpDialog size="sheet" />);
    act(() => requestStepUp());
    const panel = await screen.findByRole('alertdialog');
    expect(panel.className).toContain('sm:bottom-0');
    expect(panel.className).not.toContain('sm:top-1/2');
  });

  it('is centred from 640 up by default', async () => {
    render(<StepUpDialog />);
    act(() => requestStepUp());
    const panel = await screen.findByRole('alertdialog');
    expect(panel.className).toContain('sm:top-1/2');
  });
});

describe('step-up dialog facts', () => {
  it('shows the action, the account and where the window opens; the Polaris ID tether only while waiting', async () => {
    render(<StepUpDialog />);
    act(() => requestStepUp({ label: 'Sending the invitation' }));
    const panel = await screen.findByRole('alertdialog');
    expect(panel).toHaveTextContent('Security check');
    expect(panel).toHaveTextContent('Action');
    expect(panel).toHaveTextContent('Sending the invitation');
    expect(panel).toHaveTextContent('Polaris ID');
    expect(panel.querySelector('.step-up-tether')).toBeNull();
    act(() => setStepUpPhase('waiting', 'a'));
    expect(panel.querySelector('.step-up-tether')).not.toBeNull();
  });

  it('omits the action row with no label and names the break-glass band', async () => {
    render(<StepUpDialog />);
    act(() => requestStepUp('/auth/breakglass'));
    const panel = await screen.findByRole('alertdialog');
    expect(panel).not.toHaveTextContent('Action');
    expect(panel).toHaveTextContent('Emergency sign-in');
    expect(panel).toHaveTextContent('Skips Polaris ID');
  });

  it('shows the live time left and ring on Confirmed, blank while the session is not cached', async () => {
    const authTime = Date.now() - 60_000;
    const session = {
      authenticated: true,
      user: { id: 'u', name: null, primaryEmail: 'sam@acme.example' },
      roles: [],
      csrfToken: 'c',
      amr: 'oidc',
      authTime,
      expiresAt: authTime + 1e9,
    } as unknown as SessionResponse;
    let cached: SessionResponse | undefined;
    setStepUpSession({ read: () => cached, refetch: async () => session });
    render(<StepUpDialog />);
    act(() => requestStepUp());
    const panel = await screen.findByRole('alertdialog');
    act(() => setStepUpPhase('confirmed'));
    expect(panel).toHaveTextContent('Elevated');
    expect(panel).toHaveTextContent('Valid');
    expect(panel).not.toHaveTextContent('left');
    expect(panel).not.toHaveTextContent('sam@acme.example');
    cached = session;
    act(() => setStepUpPhase('wrong_account'));
    act(() => setStepUpPhase('confirmed'));
    const minutes = Math.floor((ELEVATION_WINDOW_MS - 60_000) / 60_000);
    expect(panel).toHaveTextContent(`${minutes}:`);
    expect(panel).toHaveTextContent('left');
    expect(panel).toHaveTextContent('sam@acme.example');
    const ring = panel.querySelectorAll('.step-up-band circle')[1];
    const dash = Number(ring?.getAttribute('stroke-dashoffset'));
    const c = 2 * Math.PI * 7;
    expect(dash / c).toBeCloseTo(60_000 / ELEVATION_WINDOW_MS, 1);
    act(() => setStepUpPhase('wrong_account'));
    expect(panel).toHaveTextContent('Use');
  });
});
