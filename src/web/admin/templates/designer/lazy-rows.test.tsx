import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';
import { TooltipProvider } from '../../../ui/index.ts';
import { DesignerProvider } from './context.tsx';
import { sampleDoc } from './fixtures.ts';
import { type IssueRow, IssueRows } from './issue-rows.tsx';
import { IssueRowsSkeleton } from './issue-skeleton.tsx';
import { LazyIssueRows } from './lazy-rows.tsx';
import { initialState } from './reducer.ts';

const doc = sampleDoc();
const rows: IssueRow[] = [
  {
    id: 'a',
    severity: 'error',
    message: 'With fix.',
    target: { section: 'colors' },
    fix: { label: 'Fix it', op: { op: 'poster-repair' } },
  },
  { id: 'b', severity: 'warning', message: 'Without fix.', target: { section: 'colors' } },
  { id: 'c', severity: 'warning', message: 'No target.', target: null },
  { id: 'd', severity: 'warning', message: 'Managed.', target: null, managed: true },
];

function wrap(node: React.ReactNode) {
  return (
    <DesignerProvider
      value={{
        state: initialState(doc),
        doc,
        edit: () => {},
        select: () => {},
        focusTarget: () => {},
        dispatch: () => {},
        assetBase: '/assets',
        readOnly: false,
        stamps: { count: 4, setCount: () => {} },
      }}
    >
      <TooltipProvider>{node}</TooltipProvider>
    </DesignerProvider>
  );
}

const shapeOf = (r: IssueRow) => ({ sub: Boolean(r.target || r.managed), fix: Boolean(r.fix) });
const parts = (li: Element) => ({
  frame: li.querySelector('.dz-issue')?.className,
  title: li.querySelector('[data-part=title]')?.className,
  sub: li.querySelector('[data-part=sub]')?.className ?? null,
  fix: li.querySelector('button:not(.dz-issue)')?.className.includes('min-h-8') ?? false,
});

describe('the skeleton row shares the real row shell', () => {
  it('matches frame, lines and fix slot for with-fix, without-fix and no-target rows', () => {
    const real = render(wrap(<IssueRows rows={rows} />)).container.querySelectorAll('li');
    const fake = render(
      <IssueRowsSkeleton shapes={rows.map(shapeOf)} />,
    ).container.querySelectorAll('li');
    expect(fake).toHaveLength(real.length);
    rows.forEach((r, i) => {
      const a = parts(real[i] as Element);
      const b = parts(fake[i] as Element);
      expect(b.frame).toBe(a.frame);
      expect(b.title).toBe(a.title);
      expect(b.sub).toBe(a.sub);
      // The fix slot: a real button carries the shared height, the placeholder a div with it.
      const slot = (fake[i] as Element).querySelector('.min-h-8');
      expect(Boolean(slot)).toBe(Boolean(r.fix));
      expect(a.fix).toBe(Boolean(r.fix));
    });
  });
});

describe('a failed load can be retried', () => {
  it('shows the callout, then the rows after Try again', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('chunk 404'))
      .mockResolvedValue({ IssueRows });
    render(wrap(<LazyIssueRows rows={rows} load={load} />));
    expect(await screen.findByText(/Issues failed to load/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('With fix.')).toBeInTheDocument();
    expect(screen.queryByText(/failed to load/)).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
