import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { fixtureOutcome, states } from '../../machine/fixtures.test-support.ts';
import { RecordScan } from './record.tsx';
import { ctx, desk, PASS, session } from './record-test-fixtures.ts';

vi.mock('../../ui/party-dock.tsx', () => ({
  PartyDock: ({ done }: { done: () => void }) => (
    <button type="button" onClick={done}>
      Review party
    </button>
  ),
}));

function setup(over: { online?: boolean; direction?: 'in' | 'out'; role?: 'desk' | 'door' } = {}) {
  const base = states.member();
  if (base.loop.s !== 'member' || !session.scanner) throw new Error('fixture');
  const state = {
    ...base,
    online: over.online ?? true,
    loop: { ...base.loop, partyReady: true as const },
  };
  const c = ctx({
    scanState: state,
    session: {
      ...session,
      scanner: {
        ...session.scanner,
        mode: 'test',
        settings: { ...session.scanner.settings, direction: over.direction ?? 'in' },
      },
      staff: { ...session.staff!, role: over.role ?? 'desk' },
      event: { unitAdmission: true } as NonNullable<ScanSession['event']>,
    },
  });
  render(
    <RecordScan
      ctx={c}
      passId={PASS}
      desk={desk}
      outcome={fixtureOutcome('ready', 'choose', { card: state.loop.card })}
    />,
  );
  return c;
}

describe('party review in the Operator record', () => {
  it('offers review and dismisses the original read, without a separate check-in shortcut', () => {
    const c = setup();
    expect(screen.queryByTestId('scan-action-check_in')).not.toBeInTheDocument();
    expect(c.keys.current?.({ c: 'primary' })).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Review party' }));
    expect(c.machine).toHaveBeenCalledExactlyOnceWith({ type: 'dismiss' });
  });
  it.each([{ online: false }, { direction: 'out' as const }, { role: 'door' as const }])(
    'blocks separate actions when review is unavailable: %o',
    (options) => {
      const c = setup(options);
      expect(screen.queryByRole('button', { name: 'Review party' })).not.toBeInTheDocument();
      expect(screen.getByText('See desk')).toBeInTheDocument();
      expect(c.keys.current?.({ c: 'primary' })).toBe(false);
    },
  );
});
