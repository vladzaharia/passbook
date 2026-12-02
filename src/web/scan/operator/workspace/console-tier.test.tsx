import { readFileSync } from 'node:fs';
import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SPLIT_MIN, tierOf, useConsoleTier, WIDE_MIN } from './console-tier.ts';

interface Entry {
  contentRect: { width: number; height: number };
  borderBoxSize?: Array<{ blockSize: number }>;
}
interface Watch {
  cb: (entries: Entry[]) => void;
  el?: Element;
}
let watchers: Watch[] = [];
const innerWidth = window.innerWidth;

function stubObserver() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      watch: Watch;
      constructor(cb: Watch['cb']) {
        this.watch = { cb };
        watchers.push(this.watch);
      }
      observe(el: Element) {
        this.watch.el = el;
      }
      disconnect() {
        watchers = watchers.filter((w) => w !== this.watch);
      }
    },
  );
}
const isZone = (w: Watch) => w.el?.matches('.op-command') ?? false;
const resize = (width: number) =>
  act(() => {
    for (const w of watchers) if (!isZone(w)) w.cb([{ contentRect: { width, height: 800 } }]);
  });
const zone = (blockSize: number) =>
  act(() => {
    for (const w of watchers)
      if (isZone(w))
        w.cb([{ contentRect: { width: 320, height: 50 }, borderBoxSize: [{ blockSize }] }]);
  });

function Host({ target }: { target: React.RefObject<HTMLDivElement | null> }) {
  const { tier, measured } = useConsoleTier(target);
  return (
    <div ref={target} data-tier={tier} data-measured={measured}>
      <search className="op-command" />
    </div>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  watchers = [];
  window.innerWidth = innerWidth;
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

  it('is a guess from the viewport until the element is measured', () => {
    stubObserver();
    window.innerWidth = 1400;
    const target = createRef<HTMLDivElement>();
    render(<Host target={target} />);
    expect(target.current).toHaveAttribute('data-measured', 'false');
    resize(800);
    expect(target.current).toHaveAttribute('data-tier', 'compact');
    expect(target.current).toHaveAttribute('data-measured', 'true');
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

describe('without subgrid', () => {
  it('gives the fallback rows the field zone height', () => {
    stubObserver();
    vi.stubGlobal('CSS', { escape: (s: string) => s, supports: () => false });
    const target = createRef<HTMLDivElement>();
    const { unmount } = render(<Host target={target} />);
    zone(74.4);
    expect(target.current?.style.getPropertyValue('--op-cmd-h')).toBe('75px');
    unmount();
    expect(watchers).toHaveLength(0);
  });

  it('leaves it unset where subgrid works', () => {
    stubObserver();
    vi.stubGlobal('CSS', { escape: (s: string) => s, supports: () => true });
    const target = createRef<HTMLDivElement>();
    render(<Host target={target} />);
    zone(74);
    expect(target.current?.style.getPropertyValue('--op-cmd-h')).toBe('');
  });

  it('the stylesheet starts the record under that height', () => {
    const css = readFileSync('src/web/scan/operator/workspace/compact.css', 'utf8');
    const at = css.indexOf('@supports not (grid-template-rows: subgrid)');
    expect(at).toBeGreaterThan(0);
    expect(css.slice(at)).toMatch(/\.op-body\s*\{\s*grid-template-rows:\s*var\(--op-cmd-h/);
  });
});
