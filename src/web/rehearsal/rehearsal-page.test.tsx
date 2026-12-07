import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PATHS } from '../../shared/tours/paths.ts';
import { allPathLessons, lessonRow, viewerOf } from './fixtures.ts';
import { RehearsalView } from './rehearsal-page.tsx';

vi.mock('../ui/page-header.tsx', () => ({
  PageHeader: ({ title, titleContent }: { title: string; titleContent?: ReactNode }) => (
    <h1>{titleContent ?? title}</h1>
  ),
}));

const CAPS = ['templates:author', 'passes:operate', 'scanning:manage', 'integrations:manage'];
const LESSONS = allPathLessons().map((l) => (l.id === 'open-a-door' ? { ...l, minutes: 12 } : l));

function show(over: Partial<Parameters<typeof RehearsalView>[0]> = {}) {
  const onStart = vi.fn();
  const onDiscard = vi.fn().mockResolvedValue(0);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RehearsalView
        lessons={LESSONS}
        progress={{}}
        viewer={viewerOf({ caps: CAPS })}
        practiceCount={0}
        onStart={onStart}
        onDiscard={onDiscard}
        {...over}
      />
    </QueryClientProvider>,
  );
  return { onStart, onDiscard };
}

describe('Rehearsal page', () => {
  it('shows the Rehearsal lockup as the heading at 24 px, with one visible name', () => {
    show();
    const h1 = screen.getByRole('heading', { level: 1, name: 'Rehearsal' });
    const lockup = h1.querySelector('[data-brand="rehearsal"][data-brand-shape="lockup"]');
    expect(lockup).not.toBeNull();
    expect((lockup as HTMLElement).style.getPropertyValue('--pb-size')).toBe('24px');
    expect(screen.getAllByText('Rehearsal')).toHaveLength(1);
  });

  it('puts the 16 px labelled badge beside, not in, on the practice bar', () => {
    show({ practiceCount: 3 });
    const h2 = screen.getByText('Practice · 3');
    const mark = screen.getByRole('img', { name: 'Rehearsal' }).closest('[data-brand="rehearsal"]');
    expect(h2.contains(mark)).toBe(false);
    expect((mark as HTMLElement).style.getPropertyValue('--pb-size')).toBe('16px');
  });

  it('leads with the path in progress and continues at its next lesson', () => {
    const { onStart } = show({
      progress: {
        'start-from-blueprint': lessonRow({ tourId: 'start-from-blueprint', status: 'done' }),
      },
    });
    const card = screen.getByTestId('current-path');
    expect(card).toHaveTextContent('Launch a pass');
    expect(card).toHaveTextContent('1 of 4 done');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onStart).toHaveBeenCalledWith('try-and-release', false);
  });

  it('lists a tile per path the viewer can take', () => {
    show({ viewer: viewerOf({ caps: CAPS.filter((c) => c !== 'scanning:manage') }) });
    const paths = screen.getByRole('region', { name: 'Paths' });
    expect(paths).toHaveTextContent('Launch a pass');
    expect(paths).not.toHaveTextContent('Run a door');
  });

  it('shows a sandbox only the sandbox paths', () => {
    show({ viewer: viewerOf({ caps: CAPS, sandbox: true }) });
    const paths = screen.getByRole('region', { name: 'Paths' });
    expect(paths.querySelectorAll('li')).toHaveLength(3);
  });

  it('searches and filters lessons, and clears', () => {
    show();
    fireEvent.change(screen.getByLabelText('Search lessons'), { target: { value: 'zzz' } });
    expect(screen.getByText('No lessons match')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.queryByText('No lessons match')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Under 10 min' }));
    expect(screen.queryByText('open a door')).toBeNull();
  });

  it('marks a done lesson and offers Again', () => {
    const { onStart } = show({
      progress: { 'issue-a-pass': lessonRow({ tourId: 'issue-a-pass', status: 'done' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Again' }));
    expect(onStart).toHaveBeenCalledWith('issue-a-pass', false);
  });

  it('shows Practice with Discard all only when there are items, and confirms first', async () => {
    const { onDiscard } = show({ practiceCount: 3 });
    expect(screen.getByText('Practice · 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard all' }));
    expect(onDiscard).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(dialog.querySelector('button:last-of-type') as HTMLElement);
    await waitFor(() => expect(onDiscard).toHaveBeenCalled());
  });

  it('hides the practice bar with no items', () => {
    show();
    expect(screen.queryByText(/^Practice/)).toBeNull();
    expect(PATHS.length).toBeGreaterThan(0);
  });
});
