import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { StaffRoster } from './staff-roster.tsx';
import { person } from './staff-test-fixtures.ts';

const NOW = 1_800_000_000_000;
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => person({ id: `s${i}`, name: `Person ${i}` }));
const base = {
  now: NOW,
  zone: 'America/Los_Angeles',
  policy: undefined,
  canManage: true,
  loading: false,
  fetching: false,
  hasMore: false,
  loadingMore: false,
  onLoadMore: vi.fn(),
  searching: false,
  setDialog: vi.fn(),
  onBadge: undefined,
};

describe('StaffRoster', () => {
  it('has no inline Add row for one person and no chips under six', () => {
    render(<StaffRoster {...base} rows={many(1)} />);
    expect(screen.queryByRole('button', { name: 'Add staff' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^All/ })).not.toBeInTheDocument();
  });

  it('adds the inline Add row for a few, filter chips from six', () => {
    const { rerender } = render(<StaffRoster {...base} rows={many(3)} />);
    expect(screen.getByRole('button', { name: 'Add staff' })).toBeInTheDocument();
    rerender(<StaffRoster {...base} rows={many(6)} />);
    expect(screen.getByRole('button', { name: /^All/ })).toBeInTheDocument();
  });

  it('shows Load more when more pages remain', () => {
    render(<StaffRoster {...base} rows={many(6)} hasMore />);
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  const rowIds = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.getAttribute('data-staff-id'));
  const mix = () => [
    person({
      id: 'live',
      name: 'Live One',
      lastScan: { at: NOW - 60_000, scannerName: 'D1' },
      today: 3,
      badgeState: 'ready',
    }),
    person({
      id: 'lockedlive',
      name: 'Locked One',
      locked: true,
      lastScan: { at: NOW - 60_000, scannerName: 'D1' },
      badgeState: 'ready',
    }),
    person({ id: 'review', name: 'Review One', badgeState: 'review' }),
    person({ id: 'off', name: 'Off One', badgeState: 'review', disabledAt: NOW - 1000 }),
    person({ id: 'nobadge', name: 'None One' }),
    person({ id: 'plain', name: 'Plain One', badgeState: 'ready' }),
  ];

  it('filters the rows by chip: live excludes locked, action excludes disabled', async () => {
    const user = userEvent.setup();
    render(<StaffRoster {...base} rows={mix()} />);
    expect(rowIds()).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: /^Scanning now/ }));
    expect(rowIds()).toEqual(['live']);
    await user.click(screen.getByRole('button', { name: /^Needs action/ }));
    expect(rowIds().sort()).toEqual(['lockedlive', 'review']);
    await user.click(screen.getByRole('button', { name: /^No badge/ }));
    expect(rowIds()).toEqual(['nobadge']);
  });

  it('shows chip counts, and drops them while more pages remain', () => {
    const { rerender } = render(<StaffRoster {...base} rows={mix()} />);
    expect(within(screen.getByRole('button', { name: /^All/ })).getByText('6')).toBeInTheDocument();
    rerender(<StaffRoster {...base} rows={mix()} hasMore />);
    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scanning now' })).toBeInTheDocument();
  });

  it('says No scans for a person with none today', () => {
    render(<StaffRoster {...base} rows={[person({ today: 0 })]} />);
    expect(screen.getByText('No scans')).toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('names a clickable row for the badge panel', () => {
    render(<StaffRoster {...base} rows={[person({ name: 'Sam K.' })]} onBadge={vi.fn()} />);
    expect(screen.getByRole('row', { name: 'Open badge panel for Sam K.' })).toBeInTheDocument();
  });
});
