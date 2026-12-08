import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { fresh, WALKIN_CONFIG } from '../fixtures.test-support.ts';
import { newWalkin } from '../reduce-walkin.ts';
import { WalkinPanel } from './walkin-panel.tsx';

afterEach(cleanup);

describe('WalkinPanel keyboard', () => {
  it('a focused field puts the keys in the panel foot, not the scroller', () => {
    const state = fresh(WALKIN_CONFIG);
    const screen_ = { ...newWalkin(), i: 2 };
    render(<WalkinPanel state={state} screen={screen_} orgName="Org" dispatch={vi.fn()} />);
    fireEvent.focus(screen.getByTestId('kiosk-walkin-typed'));
    const keys = screen.getByTestId('kiosk-keys');
    const foot = keys.closest('.kpanel-foot');
    expect(foot).not.toBeNull();
    expect(keys.closest('.kpanel-body')).toBeNull();
    const next = screen.getByTestId('kiosk-walkin-next');
    expect(foot).toContainElement(next);
    expect(keys.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('WalkinPanel after a lost response', () => {
  const review = (failed: boolean) =>
    render(
      <WalkinPanel
        state={fresh(WALKIN_CONFIG)}
        screen={{ ...newWalkin(), i: 3, failed }}
        orgName="Org"
        dispatch={vi.fn()}
      />,
    );

  it('shows the retry note and takes no edits', () => {
    review(true);
    expect(screen.getByText(KIOSK_COPY.walkIn.retry)).toBeTruthy();
    expect(screen.queryByTestId('kiosk-walkin-edit-details')).toBeNull();
    expect(screen.queryByTestId('kiosk-walkin-edit-1')).toBeNull();
    expect(screen.getByTestId('kiosk-walkin-news').hasAttribute('disabled')).toBe(true);
  });

  it('offers Edit while nothing is pending', () => {
    review(false);
    expect(screen.getByTestId('kiosk-walkin-edit-details')).toBeTruthy();
  });
});
