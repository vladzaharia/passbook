import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findTargets, foreignDialogOpen, TARGET_WAIT_MS, waitForTargets } from './targets.ts';

const rect = { width: 40, height: 20, top: 0, left: 0, right: 40, bottom: 20, x: 0, y: 0 };
function mount(id: string) {
  const el = document.createElement('div');
  el.dataset.tour = id;
  el.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
  document.body.append(el);
  return el;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('waitForTargets', () => {
  it('gives up with no targets after 1.5 s', async () => {
    const out = waitForTargets(['gone'], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(TARGET_WAIT_MS - 10);
    let settled = false;
    void out.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(20);
    expect(await out).toEqual([]);
  });

  it('resolves as soon as the target shows up', async () => {
    const out = waitForTargets(['late'], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(300);
    const el = mount('late');
    await vi.advanceTimersByTimeAsync(50);
    expect(await out).toEqual([el]);
  });

  it('resolves empty when aborted', async () => {
    const ctrl = new AbortController();
    const out = waitForTargets(['gone'], ctrl.signal);
    ctrl.abort();
    expect(await out).toEqual([]);
  });
});

describe('findTargets', () => {
  it('skips hidden elements and tries the next id', () => {
    const el = mount('b');
    el.style.display = 'none';
    mount('c');
    expect(findTargets(['b', 'c'])).toHaveLength(1);
  });
});

describe('foreignDialogOpen', () => {
  it('sees an open dialog but not the tour card', () => {
    const own = document.createElement('div');
    own.dataset.tourOwn = '';
    own.innerHTML = '<div role="dialog" data-state="open"></div>';
    document.body.append(own);
    expect(foreignDialogOpen()).toBe(false);
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    other.dataset.state = 'open';
    document.body.append(other);
    expect(foreignDialogOpen()).toBe(true);
  });
});
