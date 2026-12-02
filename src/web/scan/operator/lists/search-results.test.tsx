import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type InputMode, InputModeContext } from '../workspace/input-mode.ts';
import { type SearchResult, SearchResults } from './search-results.tsx';

afterEach(cleanup);

const row = (over: Partial<SearchResult['items'][number]> = {}): SearchResult['items'][number] => ({
  passId: '01900000-0000-7000-8000-000000000001',
  title: 'Maya Okafor',
  subtitle: null,
  templateName: 'Member',
  status: 'active',
  maskedEmail: 'm•••@g•••.com',
  photoUrl: null,
  doorState: 'out',
  lastScanAt: null,
  ...over,
});

function setup(mode: InputMode, items = [row()], query = 'oka') {
  const onOpen = vi.fn();
  const onCheckIn = vi.fn();
  render(
    <InputModeContext.Provider value={mode}>
      <SearchResults
        result={{ items, more: false } as SearchResult}
        busy={false}
        highlight={0}
        hint={null}
        error=""
        wait={0}
        query={query}
        onOpen={onOpen}
        onCheckIn={onCheckIn}
      />
    </InputModeContext.Provider>,
  );
  return { onOpen, onCheckIn };
}

describe('search results in keys mode', () => {
  it('shows options with a pointer-only Check in and a key description', () => {
    setup('keys');
    const option = screen.getByRole('option');
    const check = option.querySelector('.op-row-check');
    expect(check?.getAttribute('aria-hidden')).toBe('true');
    expect(check?.getAttribute('tabindex')).toBe('-1');
    const describedBy = option.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent).toMatch(/^Check in: .*Enter$/);
  });

  it('checks in from the row without opening it', () => {
    const { onOpen, onCheckIn } = setup('keys');
    fireEvent.click(screen.getByRole('option').querySelector('.op-row-check') as Element);
    expect(onCheckIn).toHaveBeenCalledWith('01900000-0000-7000-8000-000000000001');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('has no Check in for someone already in', () => {
    setup('keys', [row({ doorState: 'in' })]);
    const option = screen.getByRole('option');
    expect(option.querySelector('.op-row-check')).toBeNull();
    expect(option.getAttribute('aria-describedby')).toBeNull();
  });

  it('bolds the match in the name and never in the mask', () => {
    setup('keys', [row()], 'm');
    const marks = [...screen.getByRole('option').querySelectorAll('mark')].map(
      (m) => m.textContent,
    );
    expect(marks).toEqual(['M', 'm']);
    expect(screen.getByRole('option').textContent).toContain('m•••@g•••.com');
  });

  it('says no matches in one line', () => {
    setup('keys', []);
    expect(screen.getByText('No matches')).toBeTruthy();
    expect(screen.queryByText(/spelling/)).toBeNull();
  });
});

describe('search results in touch mode', () => {
  it('keeps real buttons, with no highlight', () => {
    const { onCheckIn } = setup('touch');
    expect(screen.queryByRole('option')).toBeNull();
    expect(document.querySelector('mark')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check in Maya Okafor' }));
    expect(onCheckIn).toHaveBeenCalled();
  });
});
