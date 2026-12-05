import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import '../../../lib/test-utils.tsx';
import { cadenceFor } from './rolling-cadence.ts';
import { MAX_CELLS, RollingTimeline, timelineLayout } from './rolling-timeline.tsx';

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 5);

it.each([
  [60, 24],
  [300, 24],
  [600, 12],
  [1800, 4],
] as const)('Google at %i s draws %i cells at most', (i, cells) => {
  expect(timelineLayout(cadenceFor('google', i as 60)).cells).toBe(cells);
});

it('outlines the past, current and future steps the door accepts', () => {
  // 60 s: two steps back, the current one and two ahead: 5 min of the 2 h span.
  const g = timelineLayout(cadenceFor('google', 60));
  close(g.accepted.width, (300 / 7200) * 100);
  close(g.now.right, (120 / 7200) * 100);
  close(g.now.width, (60 / 7200) * 100);
  // Apple: three 30 min periods ending at the current one; nothing ahead.
  const a = timelineLayout(cadenceFor('apple', 60));
  close(a.accepted.width, 75);
  expect(a.now.right).toBe(0);
  close(a.now.width, 25);
});

it('renders the cells and states the window on the element', () => {
  const { container } = render(<RollingTimeline cadence={cadenceFor('google', 60)} />);
  const root = container.firstElementChild as HTMLElement;
  expect(root.dataset).toMatchObject({ cells: String(MAX_CELLS), past: '2', future: '2' });
  expect(root.querySelectorAll('span')).toHaveLength(MAX_CELLS);
  expect(root.querySelector<HTMLElement>('[data-part="now"]')?.style.right).toMatch(/%$/);
});
