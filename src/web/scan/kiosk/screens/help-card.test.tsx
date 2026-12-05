import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { HelpCard } from './help-card.tsx';

afterEach(cleanup);
const brand = { name: 'Rain City Fit', logoUrl: null };
const base = {
  s: 'help',
  topic: 'kiosk_help',
  requestId: 'h1',
  onTheWay: false,
  since: 0,
  admit: null,
  phase: 'waiting',
} as const;
const show = (view: Parameters<typeof HelpCard>[0]['screen'], dispatch = vi.fn()) => {
  render(<HelpCard screen={view} brand={brand} unstaffedText="Call 555" dispatch={dispatch} />);
  return dispatch;
};

describe('the help card', () => {
  it('shows the unstaffed text when nobody can be reached, and no promise', () => {
    show(base);
    expect(screen.getByText(KIOSK_COPY.failure.seeDesk)).toBeTruthy();
    expect(screen.getByText('Call 555')).toBeTruthy();
    expect(screen.queryByText(KIOSK_COPY.help.title)).toBeNull();
  });

  it('says help is on the way when someone is reached', () => {
    show({ ...base, onTheWay: true });
    expect(screen.getByText(KIOSK_COPY.help.title)).toBeTruthy();
    expect(screen.queryByText('Call 555')).toBeNull();
  });

  it('waits for approval with no name and no reason, and Cancel is Done', () => {
    const dispatch = show({ ...base, topic: 'kiosk_admit' });
    expect(screen.getByText(KIOSK_COPY.help.approval)).toBeTruthy();
    expect(screen.queryByText('Call 555')).toBeNull();
    fireEvent.click(screen.getByTestId('kiosk-help-cancel'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'done' });
  });
});
