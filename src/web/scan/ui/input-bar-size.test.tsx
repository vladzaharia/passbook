import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InputBar } from './input-bar.tsx';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reserves the measured rows for this scanner only and resets after closing', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  const observe = vi.fn();
  const disconnect = vi.fn();
  let resize: (height: number) => void = () => {
    throw new Error('No input bar observer.');
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(update: (entries: unknown[]) => void) {
        resize = (height) => update([{ contentRect: { height } }]);
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
  const { getByTestId, rerender } = render(
    <div className="scan-shell" data-testid="owner">
      <InputBar controls={<button type="button">Camera</button>} />
    </div>,
  );
  const height = () => getByTestId('owner').style.getPropertyValue('--bar-content-h');
  expect(observe).toHaveBeenCalledWith(getByTestId('scan-input-bar'));
  resize(104);
  expect(height()).toBe('');
  vi.advanceTimersToNextFrame();
  expect(height()).toBe('104px');
  expect(document.documentElement.style.getPropertyValue('--bar-content-h')).toBe('');
  resize(128);
  resize(48);
  vi.advanceTimersToNextFrame();
  expect(height()).toBe('48px');
  resize(104);
  rerender(<div className="scan-shell" data-testid="owner" />);
  vi.advanceTimersToNextFrame();
  expect(height()).toBe('');
  expect(disconnect).toHaveBeenCalledOnce();
});
