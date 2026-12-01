import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChangedCard } from './changed-card.tsx';
import type { ChangedRow } from './changed-rows.ts';

const row: ChangedRow = {
  kind: 'override',
  key: 'api.keys',
  planValue: 2,
  value: 10,
  note: 'Pilot',
  expiresAt: Date.UTC(2026, 10, 27, 10, 53),
  expired: false,
};

describe('ChangedCard', () => {
  it('shows one line when nothing changed', () => {
    render(<ChangedCard rows={[]} timeZone="UTC" onEdit={vi.fn()} onReset={vi.fn()} />);
    expect(screen.getByText('Nothing changed from the plan.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows plan value, override value, note and expiry in the org zone', () => {
    render(
      <ChangedCard
        rows={[row]}
        timeZone="America/Los_Angeles"
        onEdit={vi.fn()}
        onReset={vi.fn()}
      />,
    );
    expect(screen.getByText(/Plan: 2 · Pilot · Until Nov 27, 2026, 2:53 AM/)).toBeTruthy();
    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('Override')).toBeTruthy();
  });

  it('calls Edit and Reset with the key', async () => {
    const onEdit = vi.fn();
    const onReset = vi.fn();
    render(<ChangedCard rows={[row]} timeZone="UTC" onEdit={onEdit} onReset={onReset} />);
    await userEvent.click(screen.getByRole('button', { name: /^Edit/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Reset/ }));
    expect(onEdit).toHaveBeenCalledWith('api.keys');
    expect(onReset).toHaveBeenCalledWith('api.keys');
  });

  it('marks an expired override and shows a hold', () => {
    render(
      <ChangedCard
        rows={[
          { ...row, expired: true },
          { kind: 'hold', channel: 'google', reason: 'Review', at: null },
        ]}
        timeZone="UTC"
        onEdit={vi.fn()}
        onReset={vi.fn()}
      />,
    );
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.getByText(/Expired Nov 27/)).toBeTruthy();
    expect(screen.getByText('Held')).toBeTruthy();
  });
});
