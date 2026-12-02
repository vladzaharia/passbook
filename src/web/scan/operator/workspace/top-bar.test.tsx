import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import { installDomShims } from '../../../lib/test-utils.tsx';
import { sessionFixture } from '../../boot/session.test-support.ts';
import { fixtureCard, fixtureOutcome } from '../../machine/fixture-data.test-support.ts';
import { InputModeContext } from './input-mode.ts';
import { TopBar, undoOf } from './top-bar.tsx';

installDomShims();

const counts = { today: 7, event: null, place: null } as unknown as ScanCounts;
const chip = { open: true, text: 'Open', sub: null };

function bar(chips: React.ReactNode) {
  render(
    <TopBar
      session={sessionFixture({})}
      chip={chip}
      counts={counts}
      logoUrl={null}
      modeLabel="Operator"
      chips={chips}
      menu={null}
      testing={null}
      onStaff={() => undefined}
    />,
  );
}

describe('TopBar count', () => {
  it('shows Today once when the device chip already carries it', () => {
    bar(<span>Today 7</span>);
    expect(screen.getAllByText(/Today/)).toHaveLength(1);
    expect(screen.queryByTestId('op-in-now')).toBeNull();
  });

  it('shows the Today count itself when no device chip does', () => {
    bar(null);
    expect(screen.getByTestId('op-in-now')).toHaveTextContent('Today');
  });
});

describe('TopBar roll call', () => {
  it('shows the roll chip in place of In now while a call runs', () => {
    const props = {
      session: sessionFixture({}),
      chip,
      counts: { today: 7, event: null, place: { name: 'Gym', inNow: 4, capacity: 10 } },
      logoUrl: null,
      modeLabel: 'Operator',
      chips: null,
      menu: null,
      testing: null,
      onStaff: () => undefined,
    } as unknown as React.ComponentProps<typeof TopBar>;
    const { rerender } = render(<TopBar {...props} />);
    expect(screen.getByTestId('op-in-now')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<TopBar {...props} rollCall={{ done: 2, total: 5 }} />);
    expect(screen.queryByTestId('op-in-now')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('2');
  });
});

describe('TopBar Undo', () => {
  const withUndo = (mode: 'touch' | 'keys', undo: { run: () => void; what: string } | null) =>
    render(
      <InputModeContext.Provider value={mode}>
        <TopBar
          session={sessionFixture({})}
          chip={chip}
          counts={counts}
          logoUrl={null}
          modeLabel="Operator"
          chips={null}
          menu={null}
          testing={null}
          onStaff={() => undefined}
          undo={undo}
        />
      </InputModeContext.Provider>,
    );

  it('shows an Undo pill in touch while something can be undone, and runs it', () => {
    const run = vi.fn();
    withUndo('touch', { run, what: 'Maya Ruiz' });
    const pill = screen.getByRole('button', { name: 'Undo Maya Ruiz' });
    expect(pill).not.toHaveAttribute('aria-keyshortcuts');
    fireEvent.click(pill);
    expect(run).toHaveBeenCalledOnce();
  });

  it('is absent with nothing to undo, in either mode', () => {
    withUndo('touch', null);
    expect(screen.queryByTestId('op-top-undo')).toBeNull();
    withUndo('keys', null);
    expect(screen.queryByTestId('op-top-undo')).toBeNull();
  });

  it('shows the pill in keys mode too, with its shortcut, and runs the same Undo', () => {
    const run = vi.fn();
    withUndo('keys', { run, what: 'Maya Ruiz' });
    const pill = screen.getByTestId('op-top-undo');
    expect(pill).toHaveAccessibleName('Undo Maya Ruiz');
    expect(pill.querySelector('.op-kbd')).toHaveTextContent(/⌘Z|Ctrl\+Z/);
    expect(pill).toHaveAttribute('aria-keyshortcuts', expect.stringMatching(/^(Meta|Control)\+Z$/));
    fireEvent.click(pill);
    expect(run).toHaveBeenCalledOnce();
  });

  it('undoOf names the newest scan and undoes it by id', () => {
    const undo = vi.fn();
    const recent = [
      {
        scanId: 's1',
        at: 1,
        undoable: true,
        outcome: fixtureOutcome('ok', null, {
          action: { id: 'check_in', label: 'Check in', kind: 'check_in' },
          card: fixtureCard({ title: 'Maya Ruiz' }),
        }),
      },
    ] as never;
    const pill = undoOf({ undoable: true, state: { recent }, undo });
    expect(pill?.what).toBe('Checked in Anna Popescu');
    pill?.run();
    expect(undo).toHaveBeenCalledWith('s1');
    expect(undoOf({ undoable: false, state: { recent }, undo })).toBeNull();
  });
});
