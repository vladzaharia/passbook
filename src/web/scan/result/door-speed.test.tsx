import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { ScanAppView } from '../app.tsx';
import {
  fixtureCard,
  fixtureDisplay,
  fixtureOutcome,
  fixtureState,
} from '../machine/fixtures.test-support.ts';
import { viewOf } from '../machine/present.ts';
import { answerOf, at, readOf, requestKey, step } from '../machine/reduce.test-support.ts';
import type { ScanState } from '../machine/types.ts';
import { SCAN_TIMING } from '../timing.ts';
import { verdictKeyOf } from './desk.ts';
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

it('replays the border for two pipelined check-ins without an idle frame between them', () => {
  motion(false);
  const first = step(fixtureState(), readOf('AAAA1111'), at(0));
  const second = step(first.state, readOf('BBBB2222'), at(10));
  const waiting = step(second.state, answerOf(requestKey(second.cmds)), at(100));
  const a = step(waiting.state, answerOf(requestKey(first.cmds)), at(300));
  const b = step(a.state, { type: 'tick' }, at(300 + SCAN_TIMING.OK_MIN_DISPLAY));
  const app = (state: ScanState) => (
    <ScanAppView
      screen={{ s: 'loop' }}
      tint={viewOf(state).tint}
      tintKey={verdictKeyOf(state.loop)}
    />
  );
  const { container, rerender } = render(app(a.state));
  const green = () => container.querySelector('.scan-frame[data-kind="green"]');
  const previous = green();
  expect(previous).not.toBeNull();
  rerender(app(b.state));
  const current = green();
  expect(current).not.toBeNull();
  expect(current).not.toBe(previous);
  const cleared = step(b.state, { type: 'dismiss' }, at(1000)).state;
  expect(verdictKeyOf(cleared.loop)).toBeUndefined();
  rerender(app(cleared));
  expect(container.querySelector('.scan-tint')).toHaveAttribute('data-tint', 'none');
  expect(green()).toBe(current);
  expect(current).toHaveAttribute('data-sweep');
});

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

describe('the verdict with a verified LiveCode', () => {
  it.each([false, true])('is in the first commit beside the cue (reduced motion %s)', (reduce) => {
    motion(reduce);
    const outcome = fixtureOutcome('ok', null, {
      card: fixtureCard(),
      display: fixtureDisplay('ok'),
      liveCode: 'verified',
    });
    render(
      <ScanAppView
        screen={{ s: 'loop' }}
        tint="green"
        card={<VerdictCard outcome={outcome} phase="rising" />}
        capsule={{ name: 'Front door', state: 'scanning', chips: null }}
      />,
    );
    // The heading is there before any animation event; the cue's own state is irrelevant to it.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Checked in|Add stamp/);
    expect(screen.getByTestId('scan-livecode-cue')).toBeInTheDocument();
  });
});
