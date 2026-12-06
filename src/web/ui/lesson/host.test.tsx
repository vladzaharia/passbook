import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LessonHost, registerHost, useLessonHost } from './host.ts';

function Probe() {
  const host = useLessonHost();
  return <output data-testid="top">{host ? host.id : 'none'}</output>;
}

describe('lesson host stack', () => {
  it('reports the newest host and falls back to the one below when it goes', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    const { getByTestId } = render(<Probe />);
    expect(getByTestId('top').textContent).toBe('none');
    let offA = () => {};
    let offB = () => {};
    act(() => {
      offA = registerHost(a);
    });
    const idA = getByTestId('top').textContent;
    expect(idA).not.toBe('none');
    act(() => {
      offB = registerHost(b);
    });
    const idB = getByTestId('top').textContent;
    expect(idB).not.toBe(idA);
    act(() => offB());
    expect(getByTestId('top').textContent).toBe(idA);
    act(() => offA());
    expect(getByTestId('top').textContent).toBe('none');
  });

  it('registers a mounted LessonHost and unregisters it on unmount', () => {
    const { getByTestId } = render(<Probe />);
    const modal = render(<LessonHost />);
    expect(getByTestId('top').textContent).not.toBe('none');
    expect(modal.container.querySelector('[data-lesson-host]')).not.toBeNull();
    modal.unmount();
    expect(getByTestId('top').textContent).toBe('none');
  });
});
