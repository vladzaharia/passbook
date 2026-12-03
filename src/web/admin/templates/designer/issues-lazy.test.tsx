import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';
import type { ValidationIssue } from '@/passkit/types.ts';
import { TooltipProvider } from '../../../ui/index.ts';
import { DesignerProvider } from './context.tsx';
import { sampleDoc } from './fixtures.ts';
import { Issues } from './issues.tsx';
import { initialState } from './reducer.ts';

function mount(issues: ValidationIssue[], focusTarget = () => {}) {
  const doc = sampleDoc();
  return render(
    <DesignerProvider
      value={{
        state: initialState(doc),
        doc,
        edit: () => {},
        select: () => {},
        focusTarget,
        dispatch: () => {},
        assetBase: '/assets',
        readOnly: false,
        stamps: { count: 4, setCount: () => {} },
      }}
    >
      <TooltipProvider>
        <Issues checking={false} issues={issues} />
      </TooltipProvider>
    </DesignerProvider>,
  );
}

const issue: ValidationIssue = {
  severity: 'error',
  code: 'ACCESS_ZONES_EMPTY',
  message: 'Member has no zones.',
  path: 'scan.access.plans[0].zones',
};

describe('Issues rows load on demand', () => {
  it('shows a placeholder, then the rows, and a click still moves focus to the part', async () => {
    const focusTarget = vi.fn();
    mount([issue], focusTarget);
    expect(document.querySelector('ul[aria-hidden]')).toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    const row = await screen.findByRole('button', { name: /zones/i });
    expect(document.querySelector('ul[aria-hidden]')).not.toBeInTheDocument();
    await userEvent.click(row);
    expect(focusTarget).toHaveBeenCalledOnce();
  });

  it('never loads the rows for a clean draft', () => {
    mount([]);
    expect(screen.getByText('Ready to save.')).toBeInTheDocument();
    expect(document.querySelector('ul[aria-hidden]')).not.toBeInTheDocument();
  });
});
