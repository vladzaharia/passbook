import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LivePlate, type LivePlateState } from './live-plate.tsx';

const WORDS: Record<LivePlateState, string> = {
  live: 'LiveCode',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
  expired: 'Code expired',
};

it.each(Object.entries(WORDS))('%s shows its word beside a decorative mark', (state, word) => {
  const { container } = render(<LivePlate state={state as LivePlateState} />);
  expect(container.textContent).toBe(`${word}${word}`);
  const status = container.querySelectorAll('[role="status"]');
  expect(status).toHaveLength(1);
  expect(status[0]?.textContent).toBe(word);
  expect(status[0]?.className).toContain('sr-only');
  expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

it('offline is grey and draws the closed frame', () => {
  const { container } = render(<LivePlate state="offline" />);
  expect(container.innerHTML).toContain('var(--lc-offline)');
  expect(container.querySelector('svg')?.getAttribute('class')).toContain('lc-closed');
});
