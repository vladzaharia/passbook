import { act, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../../result/screen-look.ts';
import { MarqueeScreen } from '../marquee-screen.tsx';
import { SLOT } from '../slots.ts';
import { PRESETS } from './index.ts';
import { formatClock, useClock } from './use-clock.ts';

const TONES = Object.keys(SLOT) as ScreenTone[];
const rows = [
  { label: 'Ticket', value: 'General' },
  { label: 'Seat', value: '7' },
];
const base = { replay: 0, brandName: 'Henry', logoUrl: null };

describe.each(['split', 'desk'] as const)('%s preset', (preset) => {
  it('is registered', () => {
    expect(PRESETS[preset]?.Layout).toBeTypeOf('function');
  });
  it.each(TONES)('renders the %s slot with a heading or status and no overflow marker', (tone) => {
    const { container } = render(
      <MarqueeScreen {...base} preset={preset} tone={tone} rows={rows} eyebrow="Welcome, Priya" />,
    );
    const layer = container.querySelector('.layer');
    expect(layer?.getAttribute('data-preset')).toBe(preset);
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(container.textContent?.trim().length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.cstage-brand')).toHaveLength(1);
    expect(container.querySelector('[data-overflow]')).toBeNull();
    // frame only on verdict slots
    expect(!!container.querySelector('.fr')).toBe(SLOT[tone].frame);
  });
  it('shows details only on an accepted entry', () => {
    const inn = render(<MarqueeScreen {...base} preset={preset} tone="accepted" rows={rows} />);
    expect(inn.container.textContent).toContain('General');
    const out = render(<MarqueeScreen {...base} preset={preset} tone="rejected" rows={rows} />);
    expect(out.container.textContent).not.toContain('General');
  });
  it('keeps a refused card anonymous', () => {
    const { container } = render(
      <MarqueeScreen
        {...base}
        preset={preset}
        tone="rejected"
        title="Dana R. is expired"
        eyebrow="Hi Dana"
      />,
    );
    expect(container.textContent).not.toMatch(/Dana|expired/i);
    expect(container.textContent).toContain(SCREEN.rejected.title);
  });
  it('puts the idle line, the reader cue and an empty modules slot on the idle screen', () => {
    const { container } = render(
      <MarqueeScreen {...base} preset={preset} tone="ready" note="Open until 10 PM" />,
    );
    expect(container.textContent).toContain('Open until 10 PM');
    expect(container.querySelector('.mq-slot-modules')?.childElementCount).toBe(0);
    expect(container.querySelector('.mq-slot-cue [data-testid="mq-cue"]')).not.toBeNull();
  });
  it('holds with Already in, no frame and no times', () => {
    const { container } = render(<MarqueeScreen {...base} preset={preset} tone="accepted" hold />);
    expect(container.textContent).toContain(CUSTOMER_COPY.holdHeadline);
    expect(container.querySelector('.fr')).toBeNull();
    expect(container.querySelector('.cstage-copy')?.textContent).not.toMatch(
      /\d:\d\d|\bAM\b|\bPM\b/,
    );
  });
  it('reads To pay on a review draft', () => {
    const { container } = render(
      <MarqueeScreen
        {...base}
        preset={preset}
        tone="review"
        draft={{ label: CUSTOMER_COPY.toPay, value: '$12.00' }}
      />,
    );
    expect(container.textContent).toContain('To pay');
  });
  it('swaps the poster art', () => {
    const { container } = render(
      <MarqueeScreen {...base} preset={preset} tone="ready" poster={<i data-testid="art" />} />,
    );
    expect(container.querySelector('[data-testid="art"]')).not.toBeNull();
  });
});

describe.each(['split', 'desk'] as const)('%s idle', (preset) => {
  it('keeps the headline and the foot in one column, with the cue and the Buddy in the foot', () => {
    const { container } = render(<MarqueeScreen {...base} preset={preset} tone="ready" />);
    expect(container.querySelectorAll('.bdy.idle > .tx h1.hl')).toHaveLength(1);
    expect(container.querySelector('.bdy.idle > .mq-bfoot [data-testid="mq-cue"]')).not.toBeNull();
    expect(
      container.querySelector(
        '.bdy.idle > .mq-bfoot .wl-buddy, .bdy.idle > .mq-bfoot .cstage-buddy',
      ),
    ).not.toBeNull();
  });
});

describe('desk clock', () => {
  it('shows the clock beside the brand, only on Desk', () => {
    const desk = render(<MarqueeScreen {...base} preset="desk" tone="ready" />);
    expect(desk.container.querySelector('.dk-hd .clk')?.textContent).toMatch(
      /^\d{1,2}:\d\d [AP]M$/,
    );
    const split = render(<MarqueeScreen {...base} preset="split" tone="ready" />);
    expect(split.container.querySelector('.clk')).toBeNull();
  });
});

describe('useClock', () => {
  afterEach(() => vi.useRealTimers());
  const at = (iso: string) => () => new Date(iso);

  it('formats in the org zone, defaulting to Los Angeles', () => {
    const noon = new Date('2030-01-15T20:15:00Z');
    expect(formatClock(noon)).toBe('12:15 PM');
    expect(formatClock(noon, 'America/New_York')).toBe('3:15 PM');
  });

  it('ticks on the minute and stops on unmount', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-15T20:15:30Z'));
    const { result, unmount } = renderHook(() => useClock());
    expect(result.current).toBe('12:15 PM');
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(result.current).toBe('12:15 PM');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe('12:16 PM');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads the injected clock', () => {
    const { result } = renderHook(() => useClock(at('2030-07-01T01:05:00Z')));
    expect(result.current).toBe('6:05 PM');
  });
});
