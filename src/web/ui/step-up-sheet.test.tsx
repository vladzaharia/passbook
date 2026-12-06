import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp, requestStepUp, setStepUpPhase } from '../lib/step-up.ts';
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

  it('turns the band to Elevated on Confirmed and Different account on wrong_account', async () => {
    render(<StepUpDialog />);
    act(() => requestStepUp());
    const panel = await screen.findByRole('alertdialog');
    act(() => setStepUpPhase('confirmed'));
    expect(panel).toHaveTextContent('Elevated · 10 min');
    expect(panel).toHaveTextContent('Valid');
    act(() => setStepUpPhase('wrong_account'));
    expect(panel).toHaveTextContent('Use');
  });
});
