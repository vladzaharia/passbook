import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp, requestStepUp } from '../lib/step-up.ts';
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
