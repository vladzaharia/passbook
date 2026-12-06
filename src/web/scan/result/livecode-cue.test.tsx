import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { LIVE_CODE_CUE_COPY } from '../../../shared/copy/scan-livecode-cue.ts';
import { fixtureCard, fixtureDisplay, fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { LiveCodeCue } from './livecode-cue.tsx';
import { ResultSheet } from './result-sheet.tsx';
import { VerdictCard } from './verdict-card.tsx';

function motion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query.includes('prefers-reduced-motion: reduce') ? reduce : false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        onchange: null,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}
afterEach(() => vi.unstubAllGlobals());

/** jsdom has no AnimationEvent, so the name is set on a plain event. */
function animationEnd(el: Element, animationName: string) {
  const e = createEvent.animationEnd(el);
  Object.defineProperty(e, 'animationName', { value: animationName });
  fireEvent(el, e);
}

const cue = () => screen.getByTestId('scan-livecode-cue');
const okOutcome = (extra: Record<string, unknown>) =>
  fixtureOutcome('ok', null, { card: fixtureCard(), display: fixtureDisplay('ok'), ...extra });

describe('LiveCodeCue', () => {
  it('is round at T0 with the verdict already present', () => {
    motion(false);
    render(
      <ResultSheet>
        <VerdictCard outcome={okOutcome({ liveCode: 'verified' })} phase="rising" />
      </ResultSheet>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Checked in|Add stamp/);
    expect(cue()).toHaveAttribute('aria-expanded', 'false');
    expect(cue()).not.toHaveAttribute('data-expanded');
  });

  it('unfolds when its animation ends, and stays open', () => {
    motion(false);
    render(<LiveCodeCue outcome={{ liveCode: 'verified' }} admit />);
    animationEnd(cue(), 'lc-seal');
    expect(cue()).toHaveAttribute('aria-expanded', 'false');
    animationEnd(cue(), 'lcr-unfold');
    expect(cue()).toHaveAttribute('aria-expanded', 'true');
    expect(cue()).toHaveTextContent('LiveCode verified');
  });

  it('shows the expanded end state at T0 under reduced motion', () => {
    motion(true);
    render(<LiveCodeCue outcome={{ liveCode: 'verified' }} admit />);
    expect(cue()).toHaveAttribute('aria-expanded', 'true');
    expect(cue()).toHaveAttribute('data-expanded', 'true');
  });

  it('lets a tap win over the animation', () => {
    motion(false);
    render(<LiveCodeCue outcome={{ liveCode: 'verified' }} admit />);
    fireEvent.click(cue());
    expect(cue()).toHaveAttribute('aria-expanded', 'true');
    animationEnd(cue(), 'lcr-unfold');
    fireEvent.click(cue());
    expect(cue()).toHaveAttribute('aria-expanded', 'false');
  });

  it('wears the sealed mark beside an admit check and the plain check elsewhere', () => {
    motion(false);
    const { container, rerender } = render(
      <LiveCodeCue outcome={{ liveCode: 'verified' }} admit />,
    );
    expect(container.querySelector('.lc-sealed')).not.toBeNull();
    rerender(<LiveCodeCue outcome={{ liveCode: 'verified' }} admit={false} />);
    expect(container.querySelector('.lc-sealed')).toBeNull();
  });

  it('draws nothing without liveCode', () => {
    motion(false);
    render(<LiveCodeCue outcome={{}} admit />);
    expect(screen.queryByTestId('scan-livecode-cue')).toBeNull();
  });

  it('portals into the sheet slot, above the sheet', () => {
    motion(false);
    render(
      <ResultSheet>
        <LiveCodeCue outcome={{ liveCode: 'verified' }} admit />
      </ResultSheet>,
    );
    expect(cue().closest('.lcr-slot')).not.toBeNull();
    expect(cue().closest('.scan-sheet-body')).toBeNull();
  });

  const WORDS = LIVE_CODE_CUE_COPY.status;
  it.each([
    [{ liveCode: 'verified' as const }, `LiveCode ${WORDS.verified}`],
    [{ liveCode: 'verified' as const, reason: 'rolling_static' }, `LiveCode ${WORDS.expected}`],
    [{ liveCode: 'verified' as const, reason: 'code_expired' }, `LiveCode ${WORDS.expired}`],
    [{ liveCode: 'verified' as const, reason: 'expired' }, `LiveCode ${WORDS.expired}`],
    [{ liveCode: 'unverified' as const }, `LiveCode ${WORDS.offline}`],
    [{ liveCode: 'other' as const, reason: 'rolling_failed' }, `LiveCode ${WORDS.refused}`],
    [{ liveCode: 'other' as const }, LIVE_CODE_CUE_COPY.other],
  ])('words %j', (outcome, text) => {
    motion(true);
    render(<LiveCodeCue outcome={outcome} admit={false} />);
    expect(cue().textContent?.replace(/\s+/g, ' ').trim()).toBe(text);
  });

  it('keeps timing and colour literals out of its CSS', () => {
    const css = readFileSync(join(__dirname, 'livecode-cue.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/i);
    expect(css).not.toMatch(/\d(ms|s)\b/);
  });
});
