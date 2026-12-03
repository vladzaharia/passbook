import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { createScanApi } from '../api/scan-api.ts';
import { LookupSheet } from './lookup-sheet.tsx';

const FRAGMENT = 'K7M2Q9XPR4TWH6VC';
const CARD = `https://passbook.mobile/account/badges/setup?badge=b1#${FRAGMENT}`;

function setup() {
  const fetchFn = vi.fn();
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
  });
  const onCode = vi.fn();
  render(<LookupSheet open api={api} onCheckIn={vi.fn()} onCode={onCode} onClose={vi.fn()} />);
  return { fetchFn, onCode, user: userEvent.setup() };
}
const box = () => screen.getByRole('textbox', { name: 'Name, email or code' });

describe('setup card URL typed or pasted into lookup', () => {
  it('as you type: no request is ever formed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fetchFn, user } = setup();
    await user.click(box());
    await user.paste(CARD);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(fetchFn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it.each([CARD, `https://passbook.mobile/account/badges/setup#${FRAGMENT}`, 'accountbadgessetup'])(
    'on Enter: refused before fetch (%s)',
    async (text) => {
      const { fetchFn, user } = setup();
      await user.click(box());
      await user.paste(text);
      await user.keyboard('{Enter}');
      await act(async () => {
        await Promise.resolve();
      });
      expect(fetchFn).not.toHaveBeenCalled();
    },
  );
});
