import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { IdentifyRecord } from '../../../../shared/contracts/scan-identify.ts';
import { installDomShims } from '../../../lib/test-utils.tsx';
import type { LookView } from '../../machine/identify-state.ts';
import type { Command } from '../keys.ts';
import { LookPane } from './look-pane.tsx';

installDomShims();

const pass = (passId: string, allowed: boolean) => ({
  passId,
  title: `Pass ${passId}`,
  status: 'active' as const,
  validity: { from: null, until: null },
  inNow: null,
  actions: [{ id: 'check_in' as const, label: 'Check in', allowed }],
});
const viewOf = (...passes: ReturnType<typeof pass>[]): LookView =>
  ({
    s: 'record',
    result: {
      id: 'r1',
      at: 1,
      outcome: 'identified',
      record: {
        holder: { title: 'Maya', subtitle: null, photoUrl: null, display: null },
        passes,
        recent: [],
      } as IdentifyRecord,
    },
  }) as unknown as LookView;

function mount(view: LookView) {
  const recordKeys = createRef<((c: Command) => boolean) | null>() as {
    current: ((c: Command) => boolean) | null;
  };
  const onCheckIn = vi.fn();
  render(
    <LookPane
      view={view}
      suggestions={[]}
      online
      api={{ addNote: vi.fn() }}
      runtime={{ notes: { add: vi.fn() }, emit: vi.fn() } as never}
      timeZone="UTC"
      keys
      recordKeys={recordKeys}
      onCheckIn={onCheckIn}
    />,
  );
  return { recordKeys, onCheckIn };
}

describe('Enter in Look up', () => {
  it('checks in the one pass the server allows', () => {
    const { recordKeys, onCheckIn } = mount(viewOf(pass('p1', false), pass('p2', true)));
    expect(recordKeys.current?.({ c: 'primary' })).toBe(true);
    expect(onCheckIn).toHaveBeenCalledWith('p2');
  });

  it('with several passes allowed does not choose: focus moves to the first Check in button', () => {
    const { recordKeys, onCheckIn } = mount(viewOf(pass('p1', true), pass('p2', true)));
    expect(recordKeys.current?.({ c: 'primary' })).toBe(true);
    expect(onCheckIn).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole('button', { name: /check in/i });
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('does nothing when no pass may be checked in', () => {
    const { recordKeys, onCheckIn } = mount(viewOf(pass('p1', false)));
    expect(recordKeys.current?.({ c: 'primary' })).toBe(false);
    expect(onCheckIn).not.toHaveBeenCalled();
  });

  it('O is not a Look up key', () => {
    const { recordKeys } = mount(viewOf(pass('p1', true)));
    expect(recordKeys.current?.({ c: 'out' })).toBe(false);
  });
});
