import { render, screen } from '@testing-library/react';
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
});
