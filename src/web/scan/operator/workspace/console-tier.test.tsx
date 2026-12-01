import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SPLIT_MIN, tierOf, useConsoleTier, WIDE_MIN } from './console-tier.ts';

let watchers: Array<(entries: Array<{ contentRect: { width: number } }>) => void> = [];

function stubObserver() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: (entries: Array<{ contentRect: { width: number } }>) => void) {
        watchers.push(cb);
      }
      observe() {}
      disconnect() {
        watchers = [];
      }
    },
  );
}
const resize = (width: number) =>
  act(() => {
    for (const w of watchers) w([{ contentRect: { width } }]);
  });

function Host({ target }: { target: React.RefObject<HTMLDivElement | null> }) {
  const tier = useConsoleTier(target);
  return (
    <div ref={target} data-tier={tier}>
      {tier}
    </div>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  watchers = [];
});

describe('tierOf', () => {
  it('cuts at 1024 and 1280', () => {
    expect(tierOf(640)).toBe('compact');
    expect(tierOf(SPLIT_MIN - 1)).toBe('compact');
    expect(tierOf(SPLIT_MIN)).toBe('split');
    expect(tierOf(WIDE_MIN - 1)).toBe('split');
    expect(tierOf(WIDE_MIN)).toBe('wide');
  });
});

describe('useConsoleTier', () => {
  it('follows the container width and keeps the element', () => {
    stubObserver();
    const target = createRef<HTMLDivElement>();
    const { container } = render(<Host target={target} />);
    const el = container.firstElementChild;
    resize(700);
    expect(el?.getAttribute('data-tier')).toBe('compact');
    resize(1100);
    expect(el?.getAttribute('data-tier')).toBe('split');
    resize(1500);
    expect(el?.getAttribute('data-tier')).toBe('wide');
    resize(900);
    expect(container.firstElementChild).toBe(el);
    expect(el?.getAttribute('data-tier')).toBe('compact');
  });

  it('ignores a zero width and stops watching on unmount', () => {
    stubObserver();
    const target = createRef<HTMLDivElement>();
    const { container, unmount } = render(<Host target={target} />);
    resize(1300);
    resize(0);
    expect(container.firstElementChild?.getAttribute('data-tier')).toBe('wide');
    unmount();
    expect(watchers).toHaveLength(0);
  });
});
