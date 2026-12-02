import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../lists/search-results.tsx';
import { RecordPreview } from './record-preview.tsx';

type Row = SearchResult['items'][number];
const row = (over: Partial<Row> = {}): Row => ({
  passId: 'p1',
  title: 'Maya Okafor',
  subtitle: null,
  templateName: 'Monthly',
  status: 'active',
  maskedEmail: 'm***@x.com',
  photoUrl: null,
  doorState: 'out',
  lastScanAt: null,
  ...over,
});
const view = (r: Row, onOpen = vi.fn(), onCheckIn = vi.fn()) => (
  <RecordPreview row={r} timeZone="UTC" onOpen={onOpen} onCheckIn={onCheckIn} />
);

describe('the search preview', () => {
  it('is a dashed card with no band and no placeholder text', () => {
    render(view(row()));
    const card = screen.getByTestId('op-record');
    expect(card.getAttribute('data-tone')).toBe('preview');
    expect(card.querySelector('.op-band')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Maya Okafor' })).toBeTruthy();
    expect(screen.queryByText(/Nothing changed/)).toBeNull();
  });

  it('offers Check in and Open as real buttons that name their keys', () => {
    const onOpen = vi.fn();
    const onCheckIn = vi.fn();
    render(view(row(), onOpen, onCheckIn));
    const checkIn = screen.getByRole('button', { name: /^Check in/ });
    const open = screen.getByRole('button', { name: /^Open/ });
    expect(checkIn.getAttribute('aria-keyshortcuts')).toContain('Enter');
    expect(open.getAttribute('aria-keyshortcuts')).toBe('Enter');
    fireEvent.click(checkIn);
    fireEvent.click(open);
    expect(onCheckIn).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('has no Check in for someone already in or a pass that is not active', () => {
    const { rerender } = render(view(row({ doorState: 'in' })));
    expect(screen.queryByRole('button', { name: /^Check in/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Open/ })).toBeTruthy();
    rerender(view(row({ status: 'voided' })));
    expect(screen.queryByRole('button', { name: /^Check in/ })).toBeNull();
  });
});
