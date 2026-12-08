import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyLoadFailure, loadSurface, screenImporters } from './load.ts';

const fakeApi = { def: { rest: 100 }, mount: vi.fn() };

afterEach(() => {
  globalThis.ErrorScenes = undefined;
});

describe('loadSurface', () => {
  it('loads the rig first, then each slug with a wait before it', async () => {
    const order: string[] = [];
    const from = {
      rig: async () => {
        order.push('rig');
        globalThis.ErrorScenes = {};
      },
      scene: async (slug: string) => {
        order.push(slug);
        (globalThis.ErrorScenes as Record<string, unknown>)[slug] = fakeApi;
      },
    };
    const between = async () => {
      order.push('idle');
    };
    const out = await loadSurface('lobby', from, between, {
      rest: ['screen-lb-a'],
      react: 'screen-lb-react',
    });
    expect(order).toEqual(['rig', 'idle', 'screen-lb-a', 'idle', 'screen-lb-react']);
    expect(Object.keys(out.apis)).toEqual(['screen-lb-a', 'screen-lb-react']);
  });

  it('fails when a scene does not register', async () => {
    const from = { rig: async () => {}, scene: async () => {} };
    const err = await loadSurface('marquee', from, undefined, { rest: ['screen-x'] }).catch(
      (e: unknown) => e,
    );
    expect(classifyLoadFailure(err)).toBe('not_registered');
  });

  it('refuses a slug with no chunk', async () => {
    const err = await screenImporters.scene('screen-missing').catch((e: unknown) => e);
    expect(classifyLoadFailure(err)).toBe('chunk_failed');
  });
});
