import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { fakeClock } from './fake-clock.ts';
import { ATTRACT_MS, DEFAULT_READER_EDGE, useIdlePhase, waysOf, welcomeOf } from './idle.ts';
import { MarqueeScreen } from './marquee-screen.tsx';

afterEach(cleanup);
const base = { replay: 0, brandName: 'Henry', logoUrl: null };

describe('idle phase', () => {
  it('goes to attract after the dwell and not before', () => {
    const clock = fakeClock();
    const { result } = renderHook(() => useIdlePhase(true, clock));
    expect(result.current).toBe('live');
    act(() => clock.advance(ATTRACT_MS - 1));
    expect(result.current).toBe('live');
    act(() => clock.advance(1));
    expect(result.current).toBe('attract');
  });
  it('is live again on the render a verdict starts, with no timer left', () => {
    const clock = fakeClock();
    const { result, rerender } = renderHook(({ on }) => useIdlePhase(on, clock), {
      initialProps: { on: true },
    });
    act(() => clock.advance(ATTRACT_MS));
    expect(result.current).toBe('attract');
    rerender({ on: false });
    expect(result.current).toBe('live');
    expect(clock.pending()).toBe(0);
  });
});

describe('cue ways and words', () => {
  it('teaches Scan, plus Tap only when the device reports NFC', () => {
    expect(waysOf(false)).toEqual(['scan']);
    expect(waysOf(true)).toEqual(['scan', 'tap']);
    expect(welcomeOf(false)).toBe(CUSTOMER_COPY.welcome);
    expect(welcomeOf(true)).toBe(CUSTOMER_COPY.welcomeTap);
    expect(welcomeOf(true, 'Welcome in')).toBe('Welcome in');
  });
  it('defaults the reader edge to top', () => {
    expect(DEFAULT_READER_EDGE).toBe('top');
  });
});

describe('idle screen', () => {
  it('shows one cue on the top edge with Scan only', () => {
    render(<MarqueeScreen {...base} tone="ready" clock={fakeClock()} />);
    const cue = screen.getByTestId('mq-cue');
    expect(cue.getAttribute('data-edge')).toBe('top');
    expect(cue.getAttribute('data-ways')).toBe('scan');
    expect(cue.textContent).toContain(CUSTOMER_COPY.cueScan);
    expect(cue.textContent).not.toContain(CUSTOMER_COPY.cueTap);
  });
  it('adds Tap with NFC and puts the cue on the given edge', () => {
    render(<MarqueeScreen {...base} tone="ready" nfc edge="bottom" clock={fakeClock()} />);
    const cue = screen.getByTestId('mq-cue');
    expect(cue.getAttribute('data-ways')).toBe('scan tap');
    expect(cue.getAttribute('data-edge')).toBe('bottom');
  });
  it('draws no cue for edge none and none on a verdict', () => {
    const { rerender } = render(
      <MarqueeScreen {...base} tone="ready" edge="none" clock={fakeClock()} />,
    );
    expect(screen.queryByTestId('mq-cue')).toBeNull();
    rerender(<MarqueeScreen {...base} tone="accepted" clock={fakeClock()} />);
    expect(screen.queryByTestId('mq-cue')).toBeNull();
  });
  it('dims by phase on idle only, never on the paused screen', () => {
    const clock = fakeClock();
    const { container, rerender } = render(<MarqueeScreen {...base} tone="ready" clock={clock} />);
    const main = container.querySelector('main');
    act(() => clock.advance(ATTRACT_MS));
    expect(main?.getAttribute('data-phase')).toBe('attract');
    rerender(<MarqueeScreen {...base} tone="ready" paused clock={clock} />);
    expect(main?.getAttribute('data-phase')).toBe('live');
  });
  it('paused shows Back soon, no cue and no data', () => {
    render(
      <MarqueeScreen
        {...base}
        tone="ready"
        paused
        title="Dana"
        eyebrow="Hi Dana"
        note="Gold"
        clock={fakeClock()}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(CUSTOMER_COPY.backSoon);
    expect(screen.queryByTestId('mq-cue')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Dana|Gold/);
  });
});
