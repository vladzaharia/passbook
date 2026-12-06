import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SceneImporters } from './load.ts';
import { classifyLoadFailure, mountErrorStage } from './mount-stage.ts';
import type { SceneApi, SceneMountOptions } from './types.ts';

function setup(register = true) {
  const destroy = vi.fn();
  const mount = vi.fn((_el: Element, _o: SceneMountOptions) => ({ destroy }));
  const importers: SceneImporters = {
    rig: vi.fn(async () => {
      if (register) globalThis.ErrorScenes = { 'not-found': { mount } satisfies SceneApi };
    }),
    scene: vi.fn(async () => {}),
  };
  let paint: (() => void) | null = null;
  const cancel = vi.fn();
  const afterPaint = (fn: () => void) => {
    paint = fn;
    return cancel;
  };
  const stage = document.createElement('div');
  return { destroy, mount, importers, afterPaint, cancel, stage, paint: () => paint?.() };
}

afterEach(() => {
  globalThis.ErrorScenes = undefined;
  vi.restoreAllMocks();
});

describe('mountErrorStage', () => {
  it('loads and mounts only after the card has painted', async () => {
    const s = setup();
    mountErrorStage(s.stage, 'not-found', {
      theme: 'dark',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    expect(s.importers.rig).not.toHaveBeenCalled();
    s.paint();
    await vi.waitFor(() => expect(s.mount).toHaveBeenCalledTimes(1));
    expect(s.mount.mock.calls[0]?.[1]).toMatchObject({ theme: 'dark', reduced: false });
    expect(s.stage.hasAttribute('data-live')).toBe(true);
  });

  it('shows the still under reduced motion and loads no chunk', () => {
    const s = setup();
    const stage = mountErrorStage(s.stage, 'not-found', {
      theme: 'light',
      reduced: true,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    expect(s.importers.rig).not.toHaveBeenCalled();
    expect(s.importers.scene).not.toHaveBeenCalled();
    stage.destroy();
    expect(s.stage.hasAttribute('data-live')).toBe(false);
  });

  it('loads the borrowed scene for a slug without its own', async () => {
    const s = setup();
    mountErrorStage(s.stage, 'bad-request', {
      theme: 'light',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    await vi.waitFor(() => expect(s.importers.scene).toHaveBeenCalledWith('not-found'));
  });

  it('destroys the scene and cancels the pending paint', async () => {
    const s = setup();
    const stage = mountErrorStage(s.stage, 'not-found', {
      theme: 'light',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    await vi.waitFor(() => expect(s.mount).toHaveBeenCalled());
    stage.destroy();
    expect(s.destroy).toHaveBeenCalledTimes(1);
    expect(s.cancel).toHaveBeenCalled();
    expect(s.stage.hasAttribute('data-live')).toBe(false);
  });

  it('mounts nothing when destroyed while the chunk was loading', async () => {
    const s = setup();
    const stage = mountErrorStage(s.stage, 'not-found', {
      theme: 'light',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    stage.destroy();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.mount).not.toHaveBeenCalled();
  });

  it('keeps the still and logs a code when the chunk fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup();
    s.importers.scene = vi.fn(async () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    mountErrorStage(s.stage, 'not-found', {
      theme: 'light',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith('error_stage.chunk_failed', expect.anything()),
    );
    expect(s.stage.hasAttribute('data-live')).toBe(false);
  });

  it('classifies a scene that did not register and one that throws while building', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(classifyLoadFailure(new Error('error scene x did not register'))).toBe('not_registered');
    const s = setup();
    s.mount.mockImplementation(() => {
      throw new Error('boom');
    });
    mountErrorStage(s.stage, 'not-found', {
      theme: 'light',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith('error_stage.mount_failed', expect.anything()),
    );
    expect(s.stage.hasAttribute('data-live')).toBe(false);
  });

  it('removes a root the rig left behind when a scene throws, so the still shows', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup();
    s.mount.mockImplementation((el: Element) => {
      const root = document.createElement('div');
      root.className = 'es';
      el.append(root);
      throw new Error('boom');
    });
    mountErrorStage(s.stage, 'not-found', {
      theme: 'light',
      reduced: false,
      afterPaint: s.afterPaint,
      importers: s.importers,
    });
    s.paint();
    await vi.waitFor(() => expect(s.mount).toHaveBeenCalled());
    await vi.waitFor(() => expect(s.stage.querySelector('.es')).toBeNull());
    expect(s.stage.hasAttribute('data-live')).toBe(false);
  });

  describe('leave', () => {
    async function live(handle: object) {
      const s = setup();
      s.mount.mockImplementation((el: Element) => {
        const root = document.createElement('div');
        root.className = 'es';
        el.append(root);
        return { destroy: s.destroy, ...handle };
      });
      const parent = document.createElement('div');
      parent.append(s.stage);
      const stage = mountErrorStage(s.stage, 'not-found', {
        theme: 'light',
        reduced: false,
        afterPaint: s.afterPaint,
        importers: s.importers,
      });
      s.paint();
      await vi.waitFor(() => expect(s.mount).toHaveBeenCalled());
      return { s, stage };
    }

    it('lifts the scene into an overlay, tucks, then removes the overlay and destroys the scene', async () => {
      let done = () => {};
      const tuck = vi.fn((fn: () => void) => {
        done = fn;
      });
      const { s, stage } = await live({ leave: tuck });
      stage.leave();
      const ghost = document.body.querySelector('.ec-stage-leaving');
      expect(ghost?.querySelector('.es')).not.toBeNull();
      expect(s.stage.querySelector('.es')).toBeNull();
      expect(s.stage.hasAttribute('data-live')).toBe(false);
      expect(tuck).toHaveBeenCalledTimes(1);
      expect(s.destroy).not.toHaveBeenCalled();
      stage.destroy();
      expect(s.destroy).not.toHaveBeenCalled();
      done();
      expect(s.destroy).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    });

    it('two leaves keep separate overlays and each ends only its own', async () => {
      const dones: (() => void)[] = [];
      const first = await live({ leave: (fn: () => void) => dones.push(fn) });
      const second = await live({ leave: (fn: () => void) => dones.push(fn) });
      first.stage.leave();
      second.stage.leave();
      expect(document.body.querySelectorAll('.ec-stage-leaving')).toHaveLength(2);
      dones[0]?.();
      expect(document.body.querySelectorAll('.ec-stage-leaving')).toHaveLength(1);
      expect(first.s.destroy).toHaveBeenCalledTimes(1);
      expect(second.s.destroy).not.toHaveBeenCalled();
      dones[1]?.();
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
      expect(second.s.destroy).toHaveBeenCalledTimes(1);
    });

    it('a second leave or a destroy after leaving neither stacks nor cancels the tuck', async () => {
      let done = () => {};
      const { s, stage } = await live({ leave: (fn: () => void) => (done = fn) });
      stage.leave();
      stage.leave();
      stage.destroy();
      expect(document.body.querySelectorAll('.ec-stage-leaving')).toHaveLength(1);
      done();
      expect(s.destroy).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    });

    it('is a plain destroy when no scene is live', () => {
      const s = setup();
      const stage = mountErrorStage(s.stage, 'not-found', {
        theme: 'light',
        reduced: false,
        afterPaint: s.afterPaint,
        importers: s.importers,
      });
      stage.leave();
      expect(s.cancel).toHaveBeenCalled();
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    });

    it('is a plain destroy when the scene cannot tuck', async () => {
      const { s, stage } = await live({});
      stage.leave();
      expect(s.destroy).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    });

    it('does nothing under reduced motion', () => {
      const s = setup();
      const stage = mountErrorStage(s.stage, 'not-found', {
        theme: 'light',
        reduced: true,
        afterPaint: s.afterPaint,
        importers: s.importers,
      });
      expect(() => stage.leave()).not.toThrow();
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    });
  });
});
