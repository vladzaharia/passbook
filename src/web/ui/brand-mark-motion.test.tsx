import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAND } from '@/generated/brand-marks/livecode.ts';
import { BrandMark, BrandPill } from './brand-mark.tsx';

const chunk = vi.hoisted(() => ({
  loaded: false,
  play: vi.fn((..._: unknown[]) => Promise.resolve()),
  stop: vi.fn(),
}));
vi.mock('@/web/lib/brand-motion/brand-motion.ts', () => {
  chunk.loaded = true;
  return { playBrandMotion: chunk.play, stopBrandMotion: chunk.stop };
});
const reduced = vi.hoisted(() => ({ on: false }));
vi.mock('@/web/lib/motion.ts', () => ({ prefersReducedMotion: () => reduced.on }));

const host = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-brand]');
const kinds = () => chunk.play.mock.calls.map((c) => c[2]);

beforeEach(() => {
  chunk.play.mockClear();
  chunk.stop.mockClear();
});

describe('brand mark motion', () => {
  // first, while the chunk is still unloaded in this module graph
  it('never loads the engine under reduced motion and ends at once', async () => {
    reduced.on = true;
    const end = vi.fn();
    const { container, unmount } = render(
      <>
        <BrandMark brand={BRAND} motion="in" onMotionEnd={end} />
        <BrandPill brand={BRAND} motion="signature" trigger="hover" />
      </>,
    );
    fireEvent.pointerEnter(container.querySelectorAll('[data-brand]')[1] as Element);
    await act(async () => {});
    expect(end).toHaveBeenCalledOnce();
    expect(host(container)?.hasAttribute('data-brand-motion')).toBe(false);
    expect(chunk.loaded).toBe(false);
    unmount();
    reduced.on = false;
  });

  it('holds the mark hidden, then plays the in on mount', async () => {
    const end = vi.fn();
    const { container } = render(<BrandMark brand={BRAND} motion="in" onMotionEnd={end} />);
    expect(host(container)?.getAttribute('data-brand-motion')).not.toBeNull();
    await waitFor(() => expect(end).toHaveBeenCalledOnce());
    expect(chunk.loaded).toBe(true);
    expect(chunk.play).toHaveBeenCalledWith(
      container.querySelector('svg'),
      'livecode',
      'in',
      undefined,
    );
    expect(host(container)?.hasAttribute('data-brand-motion')).toBe(false);
  });

  it('plays on hover and focus, once at a time', async () => {
    let finish = () => {};
    chunk.play.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    const { container } = render(<BrandMark brand={BRAND} motion="signature" trigger="hover" />);
    expect(chunk.play).not.toHaveBeenCalled();
    const el = host(container) as HTMLElement;
    fireEvent.pointerEnter(el);
    fireEvent.pointerEnter(el);
    await waitFor(() => expect(kinds()).toEqual(['signature']));
    expect(el.getAttribute('data-brand-motion')).toBe('playing');
    await act(async () => finish());
    fireEvent.focus(el);
    await waitFor(() => expect(kinds()).toEqual(['signature', 'signature']));
  });

  it('plays on a state change, not on mount', async () => {
    const { rerender } = render(
      <BrandMark brand={BRAND} motion="signature" trigger="state" motionKey={1} />,
    );
    await act(async () => {});
    expect(chunk.play).not.toHaveBeenCalled();
    rerender(<BrandMark brand={BRAND} motion="signature" trigger="state" motionKey={2} />);
    await waitFor(() => expect(kinds()).toEqual(['signature']));
  });

  it('plays the out when leaving and stops on unmount', async () => {
    const end = vi.fn();
    const { rerender, unmount } = render(<BrandMark brand={BRAND} />);
    rerender(<BrandMark brand={BRAND} leaving="trace-off" onMotionEnd={end} />);
    await waitFor(() => expect(end).toHaveBeenCalledOnce());
    expect(chunk.play.mock.calls[0]?.slice(2)).toEqual(['out', 'trace-off']);
    unmount();
    expect(chunk.stop).toHaveBeenCalledOnce();
  });

  it('does nothing with motion="none"', async () => {
    const { container } = render(<BrandMark brand={BRAND} trigger="hover" />);
    fireEvent.pointerEnter(host(container) as Element);
    await act(async () => {});
    expect(chunk.play).not.toHaveBeenCalled();
  });
});
