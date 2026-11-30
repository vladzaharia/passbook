import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { fixtureCard, fixtureDisplay, fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { VerdictCard } from '../result/verdict-card.tsx';

const keys = (digits: string) => {
  for (const d of digits) fireEvent.click(screen.getByRole('button', { name: d }));
};

describe('the desk, in place on the verdict', () => {
  const desk = (over = {}) => ({
    picker: null,
    onAmount: vi.fn(),
    onValue: vi.fn(),
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    managers: [
      { id: 'm1', name: 'Mara' },
      { id: 'm2', name: 'Noor' },
    ],
    onApprove: vi.fn(),
    ...over,
  });
  const needs = () =>
    fixtureOutcome('heads_up', 'needs_approval', {
      card: fixtureCard(),
      display: fixtureDisplay('ok'),
      approvals: true,
      action: { id: 'stamp', label: 'Add stamp', kind: 'add' },
    });

  it('offers the code with no name picked when staff sign-in is off', () => {
    const d = desk({ code: true });
    render(<VerdictCard outcome={needs()} desk={d} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use manager code' }));
    expect(screen.getByRole('dialog', { name: 'Manager code' })).toBeVisible();
    expect(screen.getByText('Approves: Add stamp')).toBeVisible();
    keys('654321');
    expect(d.onApprove).toHaveBeenCalledWith(undefined, '654321');
  });

  it('names the manager first when staff sign-in is on', () => {
    render(<VerdictCard outcome={needs()} desk={desk({ code: false })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Manager PIN' }));
    expect(screen.getByRole('dialog', { name: 'Manager PIN' })).toBeVisible();
    expect(screen.getByRole('button', { name: /Mara/ })).toBeVisible();
  });

  it('says how many tries are left after a refused code', () => {
    render(<VerdictCard outcome={needs()} desk={desk({ code: true, note: { triesLeft: 4 } })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong code. 4 tries left.');
  });
});
