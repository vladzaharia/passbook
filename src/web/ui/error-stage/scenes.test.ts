import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadScene } from './load.ts';
import { SCENE_SLUGS } from './scene-map.ts';

// The real rig and every real scene, driven by a virtual clock: nothing here reads the wall clock.
function clock() {
  let time = 0;
  let next = 1;
  const pending = new Map<number, (now: number) => void>();
  return {
    now: () => time,
    raf: (fn: (now: number) => void) => {
      pending.set(next, fn);
      return next++;
    },
    caf: (id: number) => void pending.delete(id),
    pending: () => pending.size,
    advance(ms: number, frame = 16) {
      for (let spent = 0; spent < ms; spent += frame) {
        time += frame;
        const due = [...pending.entries()];
        pending.clear();
        for (const [, fn] of due) fn(time);
      }
    },
  };
}

// jsdom has no canvas: a 2d context that accepts every call.
const context2d = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context2d as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the twelve scenes', () => {
  it.each(SCENE_SLUGS)('%s mounts, runs a virtual second, and unmounts clean', async (slug) => {
    const api = await loadScene(slug);
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const host = document.createElement('div');
    document.body.append(host);
    const c = clock();
    const handle = api.mount(host, {
      theme: 'dark',
      reduced: false,
      now: c.now,
      raf: c.raf,
      caf: c.caf,
    });
    expect(host.querySelector('.es')).not.toBeNull();
    expect(c.pending()).toBe(1);
    c.advance(1000);
    handle.destroy();
    expect(c.pending()).toBe(0);
    const timers = vi.getTimerCount();
    vi.advanceTimersByTime(5000);
    c.advance(5000);
    expect(c.pending()).toBe(0);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
    expect(host.childElementCount).toBe(0);
    expect(add.mock.calls.length).toBe(remove.mock.calls.length);
    host.remove();
  });

  it('draws one still and starts no frame under reduced motion', async () => {
    const api = await loadScene('not-found');
    const host = document.createElement('div');
    document.body.append(host);
    const c = clock();
    const handle = api.mount(host, {
      theme: 'light',
      reduced: true,
      now: c.now,
      raf: c.raf,
      caf: c.caf,
    });
    expect(c.pending()).toBe(0);
    handle.destroy();
    host.remove();
  });

  it('tears everything down when a scene throws while building', async () => {
    await loadScene('not-found');
    const stageGlobal = (
      globalThis as unknown as {
        ErrorStage: { scene(slug: string, def: object): void };
      }
    ).ErrorStage;
    stageGlobal.scene('zz-throws', {
      rest: 100,
      still: 0,
      gap: [100, 200],
      build() {
        throw new Error('scene build failed');
      },
    });
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const addWin = vi.spyOn(window, 'addEventListener');
    const removeWin = vi.spyOn(window, 'removeEventListener');
    const host = document.createElement('div');
    document.body.append(host);
    const c = clock();
    const mount = globalThis.ErrorScenes?.['zz-throws' as never] as unknown as {
      mount(el: Element, o: object): unknown;
    };
    expect(() =>
      mount.mount(host, { theme: 'light', reduced: false, now: c.now, raf: c.raf, caf: c.caf }),
    ).toThrow('scene build failed');
    expect(host.childElementCount).toBe(0);
    expect(c.pending()).toBe(0);
    expect(add.mock.calls.length).toBe(remove.mock.calls.length);
    expect(addWin.mock.calls.length).toBe(removeWin.mock.calls.length);
    host.remove();
  });
});
