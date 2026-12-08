import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import {
  LIVE_CODE_CUE_COPY,
  type LiveCodeCueStatus,
} from '../../../shared/copy/scan-livecode-cue.ts';
import { LiveCodeCueView } from './livecode-cue-view.tsx';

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

const STATUSES: LiveCodeCueStatus[] = [
  'verified',
  'expected',
  'expired',
  'unverified',
  'offline',
  'refused',
  'other',
];
const cue = () => screen.getByTestId('scan-livecode-cue');

describe('LiveCodeCueView', () => {
  it.each(STATUSES)('draws the round mark first, then the open pill, for %s', (status) => {
    motion(false);
    render(<LiveCodeCueView status={status} admit={false} />);
    expect(cue().getAttribute('data-lc')).toBe(status);
    expect(cue().querySelector('.lcr-mark svg')).not.toBeNull();
    expect(cue().getAttribute('data-expanded')).toBeNull();
    const e = createEvent.animationEnd(cue());
    Object.defineProperty(e, 'animationName', { value: 'lcr-unfold' });
    fireEvent(cue(), e);
    expect(cue().getAttribute('data-expanded')).toBe('true');
    if (status !== 'other') {
      expect(cue().textContent).toContain(LIVE_CODE_CUE_COPY.status[status]);
    }
  });
  it.each(STATUSES)(
    'shows the end state at once when expanded or on reduced motion, for %s',
    (status) => {
      motion(false);
      const { unmount } = render(<LiveCodeCueView status={status} admit={false} expanded />);
      expect(cue().getAttribute('data-expanded')).toBe('true');
      unmount();
      motion(true);
      render(<LiveCodeCueView status={status} admit={false} />);
      expect(cue().getAttribute('data-expanded')).toBe('true');
    },
  );
  it('keeps the pill out of the accessibility tree and offers one polite status line', () => {
    motion(false);
    render(<LiveCodeCueView status="verified" admit={false} />);
    expect(cue().getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('scan-livecode-status').getAttribute('aria-live')).toBe('polite');
  });
});
