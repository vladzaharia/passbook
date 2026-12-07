import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { MachineEvent } from '../machine/access-events.ts';
import { fixtureCard, fixtureState } from '../machine/fixtures.test-support.ts';
import type { ScanState } from '../machine/types.ts';
import type { ScanNotice } from './notice-chip.tsx';
import { noticesCovered, useLoopNotices, useNotices } from './use-notices.tsx';

// 2026-12-04 20:00 UTC = 12:00 PM in Los Angeles; the notices were posted on the day before.
const NOW = Date.UTC(2026, 11, 4, 20, 0);
const POSTED = Date.UTC(2026, 11, 3, 22, 47);
const n = (id: string, impact: ScanNotice['impact'], title: string): ScanNotice => ({
  id,
  title,
  body: `${title} body`,
  status: 'investigating',
  impact,
  updatedAt: POSTED,
});
const NOTICES = [n('a', 'notice', 'Planned work'), n('b', 'outage', 'Scans failing')];

function session(over: { type?: string; deviceRole?: string; notices?: ScanNotice[] } = {}) {
  return {
    scanner: {
      type: over.type ?? 'scanner',
      deviceRole: over.deviceRole ?? 'staff',
      timeZone: 'America/Los_Angeles',
    },
    notices: over.notices ?? NOTICES,
  } as unknown as ScanSession;
}

function Host({
  s,
  state,
  covered = false,
}: {
  s: ScanSession;
  state: ScanState;
  covered?: boolean;
}) {
  const notices = useNotices(s, state, covered);
  return (
    <>
      {notices.chip}
      {notices.layer}
    </>
  );
}

/** The wiring the scanner loop uses: the verdict tint and the tag card cover the chip. */
function LoopHost({ tint, tagCard }: { tint: string | undefined; tagCard: unknown }) {
  const notices = useLoopNotices(session(), fixtureState(), tint, tagCard, () => undefined);
  return <>{notices.chip}</>;
}

/** A host with the machine's overlay: a scan result clears it, as a verdict does. */
function Machine({
  s,
  dispatch,
  result,
}: {
  s: ScanSession;
  dispatch: (event: MachineEvent) => void;
  result: { deliver?: () => void };
}) {
  const [overlay, setOverlay] = useState<ScanState['overlay']>(null);
  const [covered, setCovered] = useState(false);
  result.deliver = () => {
    setOverlay(null);
    setCovered(true);
  };
  const notices = useNotices(s, fixtureState({ overlay }), covered, (event) => {
    dispatch(event);
    if (event.type === 'overlay') setOverlay(event.open);
  });
  return (
    <>
      {notices.chip}
      {notices.layer}
    </>
  );
}

const realVibrate = Object.getOwnPropertyDescriptor(navigator, 'vibrate');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (realVibrate) Object.defineProperty(navigator, 'vibrate', realVibrate);
  else Reflect.deleteProperty(navigator, 'vibrate');
});

/** Covered, the chip stays in the layout so the capsule keeps its width, but it is not shown or reachable. */
const expectCovered = () => {
  const chip = screen.getByTestId('notice-chip');
  expect(chip).toHaveAttribute('aria-hidden', 'true');
  expect(chip).toHaveAttribute('tabindex', '-1');
  expect(chip.style.visibility).toBe('hidden');
};

describe('notice chip', () => {
  it('shows the most serious note with +N', () => {
    render(<Host s={session()} state={fixtureState()} />);
    const chip = screen.getByTestId('notice-chip');
    expect(chip).toHaveTextContent('Scans failing');
    expect(chip).toHaveTextContent('+1');
    expect(chip.dataset.impact).toBe('outage');
    expect(screen.getAllByTestId('notice-chip')).toHaveLength(1);
  });

  it('is hidden on a verdict, a card, offline and an open panel', () => {
    const hidden = [
      fixtureState({ online: false }),
      fixtureState({ card: fixtureCard() as never }),
      fixtureState({ overlay: 'settings' as never }),
    ];
    for (const state of hidden) {
      const { unmount } = render(<Host s={session()} state={state} />);
      expectCovered();
      unmount();
    }
    render(<Host s={session()} state={fixtureState()} covered />);
    expectCovered();
  });

  it('is hidden while a verdict tint shows', () => {
    expect(noticesCovered('green', null)).toBe(true);
    expect(noticesCovered('red', null)).toBe(true);
    expect(noticesCovered('none', null)).toBe(false);
    expect(noticesCovered(undefined, null)).toBe(false);
    expect(noticesCovered('none', { id: 'tag' })).toBe(true);
  });

  it('the loop wiring shows the chip when idle and covers it under a verdict tint or a tag card', () => {
    const { rerender } = render(<LoopHost tint={undefined} tagCard={null} />);
    expect(screen.getByTestId('notice-chip')).not.toHaveAttribute('aria-hidden');
    rerender(<LoopHost tint="green" tagCard={null} />);
    expectCovered();
    rerender(<LoopHost tint="none" tagCard={{ id: 'tag' }} />);
    expectCovered();
  });

  it('is hidden for Kiosk and Customer screen devices', () => {
    for (const type of ['kiosk', 'customer']) {
      const { unmount } = render(<Host s={session({ type })} state={fixtureState()} />);
      expect(screen.queryByTestId('notice-chip')).toBeNull();
      unmount();
    }
  });

  it('shows nothing without notices', () => {
    render(<Host s={session({ notices: [] })} state={fixtureState()} />);
    expect(screen.queryByTestId('notice-chip')).toBeNull();
  });

  it('lists every note in the org zone and makes no sound', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    render(<Host s={session()} state={fixtureState()} />);
    fireEvent.click(screen.getByTestId('notice-chip'));
    const rows = screen.getByTestId('notice-sheet');
    expect(rows).toHaveTextContent('Scans failing');
    expect(rows).toHaveTextContent('Planned work body');
    expect(rows).toHaveTextContent('Dec 3, 2026, 2:47 PM');
    expect(rows.querySelectorAll('li')).toHaveLength(2);
    expect(play).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('holds the scanner while the sheet is open and closes on a scan result', () => {
    const dispatch = vi.fn();
    const result: { deliver?: () => void } = {};
    render(<Machine s={session()} dispatch={dispatch} result={result} />);
    fireEvent.click(screen.getByTestId('notice-chip'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'overlay', open: 'recent' });
    expect(screen.getByTestId('notice-sheet')).toBeInTheDocument();
    expectCovered();
    act(() => result.deliver?.());
    expect(screen.queryByTestId('notice-sheet')).toBeNull();
    expectCovered();
  });

  it('releases the overlay when the sheet is closed', () => {
    const dispatch = vi.fn();
    render(<Machine s={session()} dispatch={dispatch} result={{}} />);
    fireEvent.click(screen.getByTestId('notice-chip'));
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'overlay', open: null });
    expect(screen.queryByTestId('notice-sheet')).toBeNull();
  });
});
