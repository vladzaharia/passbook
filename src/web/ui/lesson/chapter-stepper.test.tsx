import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChapterStepper } from './chapter-stepper.tsx';

describe('ChapterStepper', () => {
  it('names the current chapter', () => {
    render(
      <ChapterStepper
        chapters={[
          { id: 'a', title: 'One', state: 'done' },
          { id: 'b', title: 'Two', state: 'current' },
        ]}
      />,
    );
    expect(screen.getByText('Chapter 2 of 2')).toBeTruthy();
    expect(screen.getByText('Two')).toBeTruthy();
  });

  it('counts done chapters once none is current, singular for one', () => {
    const { unmount } = render(
      <ChapterStepper chapters={[{ id: 'a', title: 'One', state: 'done' }]} />,
    );
    expect(screen.getByText('1 of 1 chapter done')).toBeTruthy();
    unmount();
    render(
      <ChapterStepper
        chapters={[
          { id: 'a', title: 'One', state: 'done' },
          { id: 'b', title: 'Two', state: 'skipped' },
          { id: 'c', title: 'Three', state: 'done' },
        ]}
      />,
    );
    expect(screen.getByText('2 of 2 chapters done')).toBeTruthy();
  });

  it('shows no marker row for a single running chapter', () => {
    render(<ChapterStepper chapters={[{ id: 'a', title: 'One', state: 'current' }]} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('Chapter 1 of 1')).toBeTruthy();
  });
});
