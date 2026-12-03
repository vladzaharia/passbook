import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';
import type { ValidationIssue } from '@/passkit/types.ts';
import { TooltipProvider } from '../../../ui/index.ts';
import { DesignerProvider } from './context.tsx';
import { sampleDoc } from './fixtures.ts';
import { Issues } from './issues.tsx';
import { initialState } from './reducer.ts';

vi.mock('./issue-rows.tsx', () => {
  throw new Error('chunk 404');
});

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

describe('Issues when the rows cannot load', () => {
  it('says what failed in place, never a skeleton', async () => {
    mount([issue]);
    expect(await screen.findByText(/Issues failed to load/)).toBeInTheDocument();
    expect(document.querySelector('ul[aria-hidden]')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
