import { act, render } from '@testing-library/react';
import { StrictMode, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorStage } from './error-stage.tsx';

const mountErrorStage = vi.hoisted(() => vi.fn());
vi.mock('./mount-stage.ts', () => ({ mountErrorStage }));

type Listener = () => void;
let schemes: Set<Listener>;
let motions: Set<Listener>;
let dark = false;
let reduce = false;

function mediaList(query: string) {
  const set = query.includes('color-scheme') ? schemes : motions;
  return {
    get matches() {
      return query.includes('color-scheme') ? dark : reduce;
    },
    addEventListener: (_: string, fn: Listener) => set.add(fn),
    removeEventListener: (_: string, fn: Listener) => set.delete(fn),
  };
}

let destroys: ReturnType<typeof vi.fn>[];
let leaves: ReturnType<typeof vi.fn>[];

beforeEach(() => {
  schemes = new Set();
  motions = new Set();
  dark = false;
  reduce = false;
  destroys = [];
  leaves = [];
  document.documentElement.removeAttribute('data-theme');
  vi.stubGlobal('matchMedia', mediaList);
  window.matchMedia = mediaList as never;
  mountErrorStage.mockReset();
  mountErrorStage.mockImplementation(() => {
    const destroy = vi.fn();
    const leave = vi.fn();
    destroys.push(destroy);
    leaves.push(leave);
    return { destroy, leave };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
});

const lastOptions = () => mountErrorStage.mock.calls.at(-1)?.[2];
const stillSrc = (c: HTMLElement) => c.querySelector('img')?.getAttribute('src');

describe('ErrorStage', () => {
  it('renders one still for the active theme', () => {
    document.documentElement.dataset.theme = 'dark';
    const { container } = render(<ErrorStage slug="not-found" />);
    expect(container.querySelectorAll('picture')).toHaveLength(1);
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(stillSrc(container)).toContain('not-found-dark-');
  });

  it('remounts the scene and swaps the still when data-theme changes', async () => {
    document.documentElement.dataset.theme = 'light';
    const { container } = render(<ErrorStage slug="not-found" />);
    expect(lastOptions()).toMatchObject({ theme: 'light' });
    await act(async () => {
      document.documentElement.dataset.theme = 'dark';
    });
    expect(lastOptions()).toMatchObject({ theme: 'dark' });
    expect(destroys[0]).toHaveBeenCalledTimes(1);
    expect(stillSrc(container)).toContain('-dark-');
  });

  it('follows the OS scheme while no theme is set', async () => {
    const { container } = render(<ErrorStage slug="not-found" />);
    expect(stillSrc(container)).toContain('-light-');
    await act(async () => {
      dark = true;
      for (const fn of schemes) fn();
    });
    expect(lastOptions()).toMatchObject({ theme: 'dark' });
    expect(stillSrc(container)).toContain('-dark-');
  });

  it('swaps to the still and stops the scene when reduced motion turns on', async () => {
    render(<ErrorStage slug="not-found" />);
    expect(lastOptions()).toMatchObject({ reduced: false });
    await act(async () => {
      reduce = true;
      for (const fn of motions) fn();
    });
    expect(destroys[0]).toHaveBeenCalledTimes(1);
    expect(lastOptions()).toMatchObject({ reduced: true });
  });

  it('removes every listener on unmount', () => {
    const { unmount } = render(<ErrorStage slug="not-found" />);
    expect(schemes.size).toBe(1);
    expect(motions.size).toBe(1);
    unmount();
    expect(schemes.size).toBe(0);
    expect(motions.size).toBe(0);
  });

  it('survives the StrictMode double mount with one live scene', () => {
    const { unmount } = render(
      <StrictMode>
        <ErrorStage slug="not-found" />
      </StrictMode>,
    );
    expect(mountErrorStage).toHaveBeenCalledTimes(2);
    expect(destroys).toHaveLength(2);
    expect(destroys[0]).toHaveBeenCalledTimes(1);
    expect(destroys[1]).not.toHaveBeenCalled();
    expect(schemes.size).toBe(1);
    unmount();
    expect(destroys[1]).toHaveBeenCalledTimes(1);
    expect(schemes.size).toBe(0);
  });

  it('tucks the scene out on unmount, and only then', async () => {
    document.documentElement.dataset.theme = 'light';
    const { unmount } = render(<ErrorStage slug="not-found" />);
    await act(async () => {
      document.documentElement.dataset.theme = 'dark';
    });
    expect(leaves[0]).not.toHaveBeenCalled();
    expect(leaves[1]).not.toHaveBeenCalled();
    unmount();
    expect(leaves[1]).toHaveBeenCalledTimes(1);
    expect(leaves[0]).not.toHaveBeenCalled();
  });

  it('rebuilds the scene when a Suspense boundary hides and re-shows the stage', async () => {
    let release = () => {};
    let blocked = false;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    function Gate() {
      if (blocked) throw gate;
      return null;
    }
    const tree = () => (
      <Suspense fallback={null}>
        <ErrorStage slug="not-found" />
        <Gate />
      </Suspense>
    );
    const { rerender, unmount } = render(tree());
    expect(mountErrorStage).toHaveBeenCalledTimes(1);
    blocked = true;
    await act(async () => {
      rerender(tree());
    });
    expect(leaves[0]).toHaveBeenCalledTimes(1);
    blocked = false;
    await act(async () => {
      release();
      await gate;
    });
    expect(mountErrorStage).toHaveBeenCalledTimes(2);
    expect(destroys[1]).not.toHaveBeenCalled();
    unmount();
    expect(leaves[1]).toHaveBeenCalledTimes(1);
  });
});
