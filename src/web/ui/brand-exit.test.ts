import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const playBuddy = vi.fn((_svg: unknown, _kind: string) => Promise.resolve());
const playLogo = vi.fn((_svg: unknown, _kind: string) => Promise.resolve());
vi.mock('./use-brand-motion.ts', () => ({
  loadBrandMotion: () => Promise.resolve({ playBuddy, playLogo }),
}));

function media(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: reduce && query.includes('reduce'), media: query })),
  );
}
const box = { width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, x: 0, y: 0 };
const withBuddy = () => {
  document.body.innerHTML = '<span data-buddy=""><svg></svg></span><svg class="wl-mark"></svg>';
  for (const el of document.querySelectorAll('svg'))
    el.getBoundingClientRect = () => ({ ...box, toJSON: () => box });
};

beforeEach(() => {
  vi.resetModules();
  playBuddy.mockClear();
  playLogo.mockClear();
  sessionStorage.clear();
  media(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('sayGoodbye', () => {
  it('Snaps on sign-out once per session, then Tucks', async () => {
    const { sayGoodbye } = await import('./brand-exit.ts');
    withBuddy();
    await sayGoodbye('sign-out');
    await sayGoodbye('sign-out');
    await sayGoodbye('ask-buddy');
    expect(playBuddy.mock.calls.map((c) => c[1])).toEqual(['snap', 'tuck', 'tuck']);
  });

  it('Snaps on dismissing Ask Buddy when the session has not snapped', async () => {
    const { sayGoodbye } = await import('./brand-exit.ts');
    withBuddy();
    await sayGoodbye('ask-buddy');
    expect(playBuddy.mock.calls.map((c) => c[1])).toEqual(['snap']);
  });

  it('Tucks on any other exit and keeps the session Snap', async () => {
    const { sayGoodbye } = await import('./brand-exit.ts');
    withBuddy();
    await sayGoodbye('other');
    await sayGoodbye('sign-out');
    expect(playBuddy.mock.calls.map((c) => c[1])).toEqual(['tuck', 'snap']);
  });

  it('plays the logo out on sign-out when no Buddy is on screen', async () => {
    const { sayGoodbye } = await import('./brand-exit.ts');
    withBuddy();
    document.querySelector('[data-buddy]')?.remove();
    await sayGoodbye('sign-out');
    expect(playLogo).toHaveBeenCalledWith(expect.anything(), 'out');
    expect(playBuddy).not.toHaveBeenCalled();
  });

  it('does nothing under reduced motion', async () => {
    media(true);
    const { sayGoodbye } = await import('./brand-exit.ts');
    withBuddy();
    await sayGoodbye('sign-out');
    expect(playBuddy).not.toHaveBeenCalled();
    expect(playLogo).not.toHaveBeenCalled();
  });
});
