import { render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ThemedLiveCodePill } from './live-code-pill-themed.tsx';

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

const plate = (c: HTMLElement) => c.querySelector('rect')?.getAttribute('fill');

it('follows <html data-theme> without a provider', () => {
  document.documentElement.dataset.theme = 'light';
  const light = plate(render(<ThemedLiveCodePill />).container);
  document.documentElement.dataset.theme = 'dark';
  const dark = plate(render(<ThemedLiveCodePill />).container);
  expect(dark?.toLowerCase()).toBe('#1a1f38');
  expect(light).not.toBe(dark);
});
