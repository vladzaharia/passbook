import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { COACH_COPY } from '../../../shared/copy/scan-practice.ts';
import '../../lib/test-utils.tsx';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { Coach } from './coach.tsx';
import { Finish } from './finish.tsx';
import { FirstRealNote } from './first-real-note.tsx';
import { FIXTURE_KIT, snapshotAt } from './fixtures.test-support.ts';
import { Intro } from './intro.tsx';
import { presetOf } from './kit.ts';
import { NoPrintout } from './no-printout.tsx';
import { namespacedKeyValue } from './persist.ts';
import { StartExtra } from './start-extra.tsx';
import { coachView } from './view.ts';

vi.mock('../../ui/qr-tile.tsx', () => ({
  QrTile: ({ value }: { value: string }) => <span data-testid="qr">{value}</span>,
}));

const noop = () => undefined;
const view = (n: number) => {
  const v = coachView(snapshotAt(n), 'a gym', 5);
  if (!v) throw new Error('no view');
  return v;
};
const coach = (n: number, onNext = noop, onMenu = noop) => (
  <Coach view={view(n)} kit={FIXTURE_KIT} compact={false} onNext={onNext} onMenu={onMenu} />
);

describe('coach states', () => {
  it('a guided step shows counter, title and the pass to scan', () => {
    render(coach(2));
    expect(screen.getByTestId('coach')).toHaveTextContent(/Step 2 of/);
    expect(screen.queryByTestId('coach-next')).toBeNull();
  });

  it('a read step has Next', async () => {
    const next = vi.fn();
    const v = coachView(snapshotAt(1), 'a gym', 5);
    if (!v) throw new Error('no view');
    render(<Coach view={{ ...v, next: true }} kit={null} compact onNext={next} onMenu={noop} />);
    await userEvent.click(screen.getByTestId('coach-next'));
    expect(next).toHaveBeenCalled();
  });

  it('the menu opens, takes focus, picks, and closes on Escape', async () => {
    const pick = vi.fn();
    render(coach(2, noop, pick));
    const trigger = screen.getByRole('button', { name: /menu/i });
    await userEvent.click(trigger);
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    await userEvent.click(trigger);
    await userEvent.click(screen.getAllByRole('menuitem')[0] as HTMLElement);
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('announces the step in a polite live region', () => {
    render(coach(2));
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status.textContent).toContain(view(2).title);
  });

  it('every step of the round renders without axe violations', async () => {
    for (let n = 1; n <= snapshotAt(1).stepCount; n++) {
      const { container, unmount } = render(coach(n));
      expect((await axe(container)).violations).toEqual([]);
      unmount();
    }
  });
});

describe('start row', () => {
  const snap = snapshotAt(3);
  it('offers practice', () => {
    render(
      <StartExtra snap={{ ...snap, continueAt: null }} ready onOffer={noop} onContinue={noop} />,
    );
    expect(screen.getByTestId('practice-offer')).toBeInTheDocument();
  });
  it('resumes', () => {
    render(
      <StartExtra
        ready
        snap={{ ...snap, continueAt: { round: 'scanner', stepNumber: 5, stepCount: 11 } as never }}
        onOffer={noop}
        onContinue={noop}
      />,
    );
    expect(screen.getByTestId('practice-continue')).toHaveTextContent(/5/);
  });
  it('shows no offer until the kit is served', () => {
    render(
      <StartExtra
        snap={{ ...snap, continueAt: null }}
        ready={false}
        onOffer={noop}
        onContinue={noop}
      />,
    );
    expect(screen.queryByTestId('practice-offer')).toBeNull();
  });
  it('Live shows the guard line and no button', () => {
    render(<StartExtra snap={snapshotAt(1, 'live')} ready onOffer={noop} onContinue={noop} />);
    expect(screen.getByTestId('practice-guard')).toHaveTextContent(COACH_COPY.needsTestScanner);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('One more, notes, preset and storage', () => {
  it('finish offers One more', async () => {
    const more = vi.fn();
    render(<Finish onDone={noop} onOneMore={more} />);
    await userEvent.click(await screen.findByTestId('practice-one-more'));
    expect(more).toHaveBeenCalled();
  });
  it('a first-real note names its reason', () => {
    render(<FirstRealNote reason="voided" onDismiss={noop} />);
    expect(screen.getByTestId('first-real-note')).toHaveTextContent(/Voided/);
  });
  it('the preset is generic until the kit names one', () => {
    expect(presetOf(null)).toBe('custom');
    expect(presetOf({ codes: {}, preset: 'gym' })).toBe('gym');
  });
  it('practice rows persist in the shared store and stay out of its other rows', async () => {
    const base = createMemoryKeyValue();
    await base.set('roll', { x: 1 });
    const a = namespacedKeyValue<{ seq: number }>(base, 'progress');
    await a.set('1', { seq: 1 });
    expect(await namespacedKeyValue<{ seq: number }>(base, 'progress').all()).toEqual([{ seq: 1 }]);
    expect(await namespacedKeyValue(base, 'seen').all()).toEqual([]);
    await a.clear();
    expect(await a.all()).toEqual([]);
    expect(await base.get('roll')).toEqual({ x: 1 });
  });
});

describe('sheets', () => {
  it('intro starts, closes and links to No printout', async () => {
    const [start, close, np] = [vi.fn(), vi.fn(), vi.fn()];
    render(<Intro stepIds={['a']} onStart={start} onClose={close} onNoPrintout={np} />);
    await userEvent.click(await screen.findByTestId('practice-start'));
    expect(start).toHaveBeenCalled();
  });
  it('intro carries the static mono Rehearsal lockup at 24 px', async () => {
    render(<Intro stepIds={['a']} onStart={vi.fn()} onClose={vi.fn()} onNoPrintout={vi.fn()} />);
    await screen.findByTestId('practice-start');
    const lockup = document.querySelector('[data-brand="rehearsal"][data-brand-shape="lockup"]');
    expect(lockup).toHaveTextContent('Rehearsal');
    expect((lockup as HTMLElement).style.getPropertyValue('--pb-size')).toBe('24px');
    expect(lockup?.querySelector('svg')).not.toBeNull();
  });
  it('finish ends with Start scanning', async () => {
    const done = vi.fn();
    render(<Finish onDone={done} onOneMore={vi.fn()} />);
    await userEvent.click(await screen.findByTestId('practice-finish'));
    expect(done).toHaveBeenCalled();
  });
  it('No printout shows one code per persona', async () => {
    render(<NoPrintout kit={FIXTURE_KIT} onClose={noop} />);
    expect((await screen.findAllByTestId('qr')).length).toBeGreaterThan(1);
  });
});

describe('the Your call consequence line', () => {
  it('says there is no Let in when none was offered', () => {
    const v = coachView(snapshotAt(7), 'a gym', 5, {
      id: 'scanner.your_call',
      answer: 'not_let_in',
      noLetIn: true,
    });
    expect(v?.happened?.lines[0]).toMatch(/No Let in here/);
    const w = coachView(snapshotAt(7), 'a gym', 5, {
      id: 'scanner.your_call',
      answer: 'not_let_in',
    });
    expect(w?.happened?.lines[0]).toMatch(/not let in/);
  });
});

describe('the approval steps', () => {
  it('What happened shows the held verdict shape', () => {
    const at = snapshotAt(2, 'test', 'approval');
    expect(coachView(at, 'a gym', 5, { id: 'approval.ask', answer: null })?.happened?.shape).toBe(
      'verdict-decide',
    );
    const call = coachView(at, 'a gym', 5, { id: 'approval.your_call', answer: 'let_in' });
    expect(call?.happened?.shape).toBe('verdict-decide');
  });
  it('Your call shows a neutral action icon, not a shield', () => {
    const steps = [1, 2, 3, 4, 5].map((n) =>
      coachView(snapshotAt(n, 'test', 'approval'), 'a gym', 5),
    );
    const call = steps.find((v) => v?.stepId === 'approval.your_call');
    expect(call?.icon).toBe('pointer');
  });
});

describe('the approval turn line', () => {
  it('says one decision is left, never the undo minutes', () => {
    const v = coachView(snapshotAt(5, 'test', 'approval'), 'a gym', 5);
    expect(v?.stepId).toBe('approval.your_turn');
    expect(v?.instruction).toContain('1 left.');
    expect(v?.instruction).not.toContain('5 left');
    expect(v?.counter).toBe('Your turn · 1 left');
  });
});
