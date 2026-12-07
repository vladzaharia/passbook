import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_CHECKING_COPY } from '../../../shared/copy/scan-checking.ts';
import { MarqueeScreen } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null };
const brandStyle = (accent: string) => ({ '--scan-org-accent': accent }) as React.CSSProperties;

describe('MarqueeScreen reading state', () => {
  it('draws the shared checking ticket with the pass glyph', () => {
    const { container } = render(<MarqueeScreen {...base} tone="checking" />);
    const ticket = container.querySelector('[data-testid="mq-reading"] .chk');
    expect(ticket).not.toBeNull();
    expect(ticket?.getAttribute('data-glyph')).toBe('pass');
    expect(container.querySelector('.ld')).toBeNull();
  });
});

describe('MarqueeScreen brand clash', () => {
  const layerOf = (container: HTMLElement) => container.querySelector('.layer');
  const accentOf = (container: HTMLElement) =>
    (container.querySelector('main') as HTMLElement).style.getPropertyValue('--scan-org-accent');

  it('uses the system frame when the brand reads as the verdict colour (ok)', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('#16a34a')} />,
    );
    expect(layerOf(container)?.getAttribute('data-tone')).toBe('ok');
    expect(layerOf(container)?.getAttribute('data-brand')).toBe('system');
    expect(accentOf(container)).toBe('#16a34a');
  });
  it('uses the system frame when the brand reads as the neutral colour (neu)', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="checkedOut" style={brandStyle('#38bdf8')} />,
    );
    expect(layerOf(container)?.getAttribute('data-tone')).toBe('neu');
    expect(layerOf(container)?.getAttribute('data-brand')).toBe('system');
  });
  it('keeps the brand tint when it does not clash', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('#7c3aed')} />,
    );
    expect(layerOf(container)?.hasAttribute('data-brand')).toBe(false);
    expect(accentOf(container)).toBe('#7c3aed');
  });
  it('treats an invalid hex as a clash (system frame) without crashing', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="accepted" style={brandStyle('not-a-colour')} />,
    );
    expect(layerOf(container)?.getAttribute('data-brand')).toBe('system');
  });
  it('has no clash and no crash without a brand', () => {
    const { container } = render(<MarqueeScreen {...base} tone="accepted" />);
    expect(layerOf(container)).not.toBeNull();
    expect(layerOf(container)?.hasAttribute('data-brand')).toBe(false);
    expect(accentOf(container)).toBe('');
  });
});

describe('MarqueeScreen reading clock', () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());
  const label = (c: HTMLElement) => c.querySelector('.chk-label')?.textContent ?? null;

  it('keeps the screen clock across a preset change and a remount', () => {
    const { container, rerender, unmount } = render(
      <MarqueeScreen {...base} tone="checking" readId="r1" preset="greeting" />,
    );
    act(() => void vi.advanceTimersByTime(2000));
    expect(label(container)).toBe(SCAN_CHECKING_COPY.long);
    rerender(<MarqueeScreen {...base} tone="checking" readId="r1" preset="validator" />);
    expect(label(container)).toBe(SCAN_CHECKING_COPY.long);
    unmount();
  });
  it('starts again for a new read', () => {
    const { container, rerender } = render(<MarqueeScreen {...base} tone="checking" readId="r1" />);
    act(() => void vi.advanceTimersByTime(2000));
    rerender(<MarqueeScreen {...base} tone="checking" readId="r2" />);
    expect(label(container)).toBeNull();
    act(() => void vi.advanceTimersByTime(400));
    expect(label(container)).toBe(SCAN_CHECKING_COPY.checking);
  });
  it('asks for staff at once when the screen is offline', () => {
    const { container } = render(<MarqueeScreen {...base} tone="checking" readId="r1" offline />);
    expect(label(container)).toBe(SCAN_CHECKING_COPY.offline.customer);
  });
  it('shows "Checking pass" at 400 ms and "Still checking…" at 2 s in the gallery', () => {
    const now = () => 100_000;
    const at = (ms: number) => ({ since: now() - ms, now });
    const { container, rerender } = render(
      <MarqueeScreen {...base} tone="checking" readingClock={at(400)} />,
    );
    expect(label(container)).toBe(SCAN_CHECKING_COPY.checking);
    rerender(<MarqueeScreen {...base} tone="checking" readingClock={at(2000)} />);
    expect(label(container)).toBe(SCAN_CHECKING_COPY.long);
  });
  it('draws the mark alone in a small preset', () => {
    const { container } = render(
      <MarqueeScreen
        {...base}
        tone="checking"
        readingClock={{ since: 0, now: () => 400 }}
        preset="frame"
      />,
    );
    expect(container.querySelector('.chk-mark')).not.toBeNull();
    expect(container.querySelector('.chk-label')).toBeNull();
  });
});
