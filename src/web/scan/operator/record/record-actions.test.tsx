import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InputModeContext } from '../workspace/input-mode.ts';
import { RecordActions } from './record-actions.tsx';
import type { Act, Actions } from './record-model.ts';

const act = (id: string, label: string, key: Act['key'], icon: Act['icon']): Act => ({
  id,
  label,
  key,
  icon,
  run: { kind: 'note' } as unknown as Act['run'],
});
const actions: Actions = {
  primary: act('in', 'Check in', 'Enter', 'check'),
  others: [
    act('note', 'Note', 'N', 'note'),
    act('photo', 'Photo', 'P', 'photo'),
    act('out', 'Mark out', 'O', 'out'),
  ],
  reason: null,
  viewOnly: false,
};
const view = (mode: 'keys' | 'touch') => (
  <InputModeContext.Provider value={mode}>
    <RecordActions actions={actions} busy={false} onRun={vi.fn()} />
  </InputModeContext.Provider>
);

describe('the record actions in keys mode', () => {
  it('orders Primary, Note, Photo, then Mark out, each with its cap', () => {
    render(view('keys'));
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('data-testid'));
    expect(names).toEqual([
      'scan-action-in',
      'scan-action-note',
      'scan-action-photo',
      'scan-action-out',
    ]);
    expect(document.querySelectorAll('.op-actions .op-kbd')).toHaveLength(4);
  });

  it('names a secondary button for a narrow bar, and keeps the primary label', () => {
    render(view('keys'));
    expect(screen.getByTestId('scan-action-note').getAttribute('aria-label')).toBe('Note');
    expect(screen.getByTestId('scan-action-note').getAttribute('title')).toContain('Note');
    expect(screen.getByTestId('scan-action-in').getAttribute('aria-label')).toBeNull();
  });

  it('adds no names or caps on touch', () => {
    render(view('touch'));
    expect(screen.getByTestId('scan-action-note').getAttribute('aria-label')).toBeNull();
    expect(document.querySelectorAll('.op-actions .op-kbd')).toHaveLength(0);
  });
});
