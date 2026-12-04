import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import '../lib/test-utils.tsx';
import { InfoTip } from './info-tip.tsx';
import { loadTooltips, TooltipProvider } from './tooltip.tsx';

describe('InfoTip', () => {
  it('is a button named by its label that shows the meaning on focus', async () => {
    await act(() => loadTooltips());
    render(
      <TooltipProvider>
        <InfoTip label="About hard limit">Nobody gets in past the limit.</InfoTip>
      </TooltipProvider>,
    );
    const button = screen.getByRole('button', { name: 'About hard limit' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.setup().tab();
    expect(button).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Nobody gets in past the limit.');
  });

  it('grows to a 44 px target on touch without moving the label', () => {
    render(<InfoTip label="About it">Meaning</InfoTip>);
    const cls = screen.getByRole('button', { name: 'About it' }).className;
    expect(cls).toContain('pointer-coarse:size-11');
    expect(cls).toContain('pointer-coarse:-m-3');
  });
});
