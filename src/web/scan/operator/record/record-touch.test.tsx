import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { installDomShims } from '../../../lib/test-utils.tsx';
import { InputModeContext } from '../workspace/input-mode.ts';
import { PinDialog } from './pin-dialog.tsx';
import { RecordActions } from './record-actions.tsx';
import type { Act, Actions } from './record-model.ts';

installDomShims();

const act = (id: Act['id'], over: Partial<Act> = {}): Act =>
  ({ id, label: id, icon: 'note', key: null, lock: null, ...over }) as Act;
const actions = (others: Act[], primary: Act | null = act('check_in', { key: 'Enter' })) =>
  ({ primary, others, reason: null, viewOnly: false }) as unknown as Actions;
const inMode = (mode: 'touch' | 'keys', ui: React.ReactNode) =>
  render(<InputModeContext.Provider value={mode}>{ui}</InputModeContext.Provider>);

describe('record actions on a touch console', () => {
  it('drops the key caps and keeps them in keys mode', () => {
    const a = actions([act('note', { key: 'N' })]);
    const { unmount } = inMode(
      'touch',
      <RecordActions actions={a} busy={false} onRun={() => undefined} />,
    );
    expect(document.querySelector('.op-keycap')).toBeNull();
    unmount();
    inMode('keys', <RecordActions actions={a} busy={false} onRun={() => undefined} />);
    expect(document.querySelector('.op-keycap')).not.toBeNull();
  });

  it('sets a gap before Mark out and never runs a locked action', () => {
    const onRun = vi.fn();
    inMode(
      'touch',
      <RecordActions
        actions={actions([act('note'), act('out', { lock: 'role' })])}
        busy={false}
        onRun={onRun}
      />,
    );
    const bar = document.querySelector('.op-actions');
    const gap = bar?.querySelector('.op-act-gap');
    expect(gap?.nextElementSibling).toBe(screen.getByTestId('scan-action-out'));
    fireEvent.click(screen.getByTestId('scan-action-out'));
    expect(onRun).not.toHaveBeenCalled();
  });
});

describe('the PIN on a touch console', () => {
  const desk = (onApprove = vi.fn()) => ({
    managers: [{ id: 'm1', name: 'Ana R.' }],
    code: false,
    approvals: 'managers' as const,
    note: undefined,
    onApprove,
  });
  const dialog = (mode: 'touch' | 'keys', onApprove = vi.fn()) =>
    inMode(
      mode,
      <PinDialog open onOpenChange={() => undefined} desk={desk(onApprove)} name="Maya" />,
    );

  it('is a keypad with no text field, and sends the six digits once', () => {
    const onApprove = vi.fn();
    dialog('touch', onApprove);
    expect(screen.getByTestId('op-pin-pad')).toBeInTheDocument();
    expect(document.querySelector('input')).toBeNull();
    for (const d of '123456') fireEvent.click(screen.getByRole('button', { name: d }));
    expect(onApprove).toHaveBeenCalledExactlyOnceWith('m1', '123456');
  });

  it('shows Greenlight once, as the lockup, and no repeat line', () => {
    dialog('touch');
    const dlg = screen.getByTestId('op-pin');
    expect(dlg.querySelectorAll('[data-brand="greenlight"]')).toHaveLength(1);
    expect(dlg.querySelector('.op-pin-held')).toBeNull();
    expect(dlg.textContent).not.toContain('needs a Greenlight');
  });

  it('keeps the field form in keys mode', () => {
    dialog('keys');
    expect(screen.queryByTestId('op-pin-pad')).toBeNull();
    expect(document.querySelector('input')).not.toBeNull();
  });
});
