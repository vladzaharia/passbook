import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { ScanAppView } from '../app.tsx';
import { fixtureCard, fixtureDisplay, fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { VerdictCard } from './verdict-card.tsx';

/** Door speed: the verdict is in the first commit, whatever the motion setting. No clock is read. */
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

describe.each([false, true])(
  'the verdict renders in the first commit (reduced motion %s)',
  (reduce) => {
    it('on its own and inside the sheet and frame', () => {
      motion(reduce);
      const outcome = fixtureOutcome('ok', null, {
        card: fixtureCard(),
        display: fixtureDisplay('ok'),
      });
      const { container } = render(
        <ScanAppView
          screen={{ s: 'loop' }}
          tint="green"
          card={<VerdictCard outcome={outcome} phase="rising" />}
          capsule={{ name: 'Front door', state: 'scanning', chips: null }}
        />,
      );
      // No timer, frame or animation end was awaited: the text and the colour are already there.
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Checked in|Add stamp/);
      expect(screen.getByTestId('scan-sheet')).toBeInTheDocument();
      expect(container.querySelector('.scan-tint')).toHaveAttribute('data-tint', 'green');
    });
  },
);
