import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const playLogo = vi.fn((_svg: unknown, _kind: string) => Promise.resolve());
vi.mock('../use-brand-motion.ts', () => ({
  loadedBrandMotion: () => ({ playLogo, stopBrandMotion: vi.fn() }),
  loadBrandMotion: () => Promise.resolve({ playLogo, stopBrandMotion: vi.fn() }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...p }: { children: React.ReactNode }) => <a {...p}>{children}</a>,
}));

function media(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

beforeEach(() => {
  vi.resetModules();
  playLogo.mockClear();
  sessionStorage.clear();
  media(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('the logo hello', () => {
  it('plays once per page load, not on a later mount', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    const first = render(<Wordmark />);
    expect(first.container.querySelector('svg.wl-mark')).toHaveAttribute('data-hello', 'true');
    expect(playLogo).toHaveBeenCalledTimes(1);
    expect(playLogo.mock.calls[0]?.[1]).toBe('in');
    first.unmount();
    const second = render(<Wordmark />);
    expect(second.container.querySelector('svg.wl-mark')).not.toHaveAttribute('data-hello');
    expect(playLogo).toHaveBeenCalledTimes(1);
  });

  it('never plays on a surface that opts out', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    render(<Wordmark hello={false} />);
    expect(playLogo).not.toHaveBeenCalled();
  });

  it('plays on the surface lockup mark', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    render(<Wordmark surface="Console" />);
    expect(playLogo).toHaveBeenCalledTimes(1);
  });

  it('shows the rest pose under reduced motion: no motion attribute, no chunk call', async () => {
    media(true);
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark />);
    expect(container.querySelector('svg.wl-mark')).not.toHaveAttribute('data-logo-motion');
    expect(playLogo).not.toHaveBeenCalled();
  });
});
