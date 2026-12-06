import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckingHandoff } from './checking-handoff.tsx';
import { CheckingSlot, checkingGlyphOf } from './checking-slot.tsx';

function frame(active: boolean) {
  return (
    <>
      <CheckingHandoff active={active} />
      {active ? <CheckingSlot since={Date.now()} /> : <section className="scan-result" />}
    </>
  );
}

describe('the hand-off', () => {
  let animate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    animate = vi.fn(() => ({ addEventListener: vi.fn(), cancel: vi.fn() }));
    Element.prototype.animate = animate as unknown as Element['animate'];
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (Element.prototype as { animate?: unknown }).animate;
  });

  it('grows a ghost from the ticket to the result when the check ends', () => {
    const { rerender } = render(frame(true));
    expect(screen.queryByTestId('checking-ghost')).toBeNull();
    rerender(frame(false));
    expect(screen.getByTestId('checking-ghost')).toBeInTheDocument();
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('draws nothing under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const { rerender } = render(frame(true));
    rerender(frame(false));
    expect(screen.queryByTestId('checking-ghost')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('draws nothing when no check ran', () => {
    const { rerender } = render(frame(false));
    rerender(frame(false));
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.queryByTestId('checking-ghost')).toBeNull();
  });
});

describe('the staff glyph', () => {
  it('follows the input', () => {
    expect(checkingGlyphOf(undefined)).toBe('camera');
    expect(checkingGlyphOf({ method: 'nfc' } as never)).toBe('tag');
    expect(checkingGlyphOf({ method: 'camera' } as never)).toBe('camera');
    expect(checkingGlyphOf({ method: 'manual' } as never)).toBe('typed');
    expect(checkingGlyphOf({ method: 'wedge' } as never)).toBe('reader');
  });
});
