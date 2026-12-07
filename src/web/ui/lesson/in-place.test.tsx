import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lessonMeta } from '../../rehearsal/fixtures.ts';
import { LessonEmptyAction } from './lesson-empty-action.tsx';
import { PracticeBadge } from './practice-badge.tsx';

const start = vi.fn();
vi.mock('../../../generated/tour-index.ts', async (orig) => ({
  ...(await orig<object>()),
  LESSON_META: [lessonMeta('issue-a-pass', { title: 'Issue a pass' })],
}));
vi.mock('./lesson-button.tsx', () => ({
  useLessonDock: () => ({ start, active: null, step: null }),
}));
const items = vi.hoisted(() => ({
  data: { items: [{ id: 'p1' }] } as { items: { id: string }[] } | undefined,
}));
vi.mock('./practice-query.ts', () => ({ usePracticeItems: () => items }));

afterEach(() => vi.clearAllMocks());

describe('LessonEmptyAction', () => {
  it('starts the lesson that makes the first item', () => {
    render(<LessonEmptyAction lessonId="issue-a-pass" />);
    fireEvent.click(screen.getByRole('button', { name: 'Rehearse: Issue a pass' }));
    expect(start).toHaveBeenCalledWith('issue-a-pass');
  });

  it('renders nothing for a lesson that is not there', () => {
    const { container } = render(<LessonEmptyAction lessonId="nope" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PracticeBadge', () => {
  const wrap = (id: string) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PracticeBadge orgId="o1" id={id} />
      </QueryClientProvider>,
    );

  it('marks a practice item, and only that one', async () => {
    wrap('p1');
    await waitFor(() => expect(screen.getByText('Practice')).toBeInTheDocument());
    wrap('p2');
    expect(screen.getAllByText('Practice')).toHaveLength(1);
  });

  it('shows nothing while the list loads', () => {
    items.data = undefined;
    wrap('p1');
    expect(screen.queryByText('Practice')).toBeNull();
  });
});
