import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Kbd } from './command-field.tsx';
import { flashKey } from './focus.ts';

afterEach(() => vi.useRealTimers());

describe('flashKey', () => {
  it('marks the element for the command, which is where the keycap flash CSS looks', () => {
    vi.useFakeTimers();
    const { container } = render(
      <button type="button" data-command="out">
        <Kbd>O</Kbd>
      </button>,
    );
    const button = container.querySelector('[data-command="out"]') as HTMLElement;
    flashKey('out');
    expect(button.hasAttribute('data-fired')).toBe(true);
    expect(button.querySelector('.op-kbd')).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(button.hasAttribute('data-fired')).toBe(false);
  });

  it('a second flash restarts the 160 ms window instead of being cut short by the first timer', () => {
    vi.useFakeTimers();
    const { container } = render(<button type="button" data-command="out" />);
    const button = container.querySelector('[data-command="out"]') as HTMLElement;
    flashKey('out');
    vi.advanceTimersByTime(100);
    flashKey('out');
    vi.advanceTimersByTime(100);
    expect(button.hasAttribute('data-fired')).toBe(true);
    vi.advanceTimersByTime(60);
    expect(button.hasAttribute('data-fired')).toBe(false);
  });
});
