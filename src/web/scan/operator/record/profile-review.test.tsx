import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfileView } from '../../../../shared/contracts/scan-profile-view.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { ProfileReview } from './profile-review.tsx';

function setup() {
  const show: Extract<StaffProfileView, { step: 'display' }> = {
    step: 'display',
    receiptId: 'test-receipt',
    expiresAt: Date.now() + 15000,
    use: 'ongoing',
    nameChanged: true,
    earlierPortraits: ['sample-1'],
    outputs: [
      { output: 'full_name', value: 'Alex Example' },
      { output: 'portrait', version: 'sample-2' },
      { output: 'age_threshold', threshold: 18, value: true },
    ],
  };
  const api = {
    profileView: vi
      .fn<ScanApi['profileView']>()
      .mockResolvedValueOnce(show)
      .mockResolvedValue({ step: 'unchanged' }),
    profileOutcome: vi.fn<ScanApi['profileOutcome']>().mockResolvedValue({ step: 'recorded' }),
  };
  const finish = vi.fn();
  const panel = (id: string) => (
    <StrictMode>
      <ProfileReview api={api} attemptId={id} onFinish={finish} />
    </StrictMode>
  );
  const ui = render(panel('first'));
  return { show, api, finish, ui, panel };
}

afterEach(() => vi.useRealTimers());

describe('private profile review', () => {
  it('asks separately for the earlier name and erases the display on a match', async () => {
    const { api, finish } = setup();
    await screen.findByText('Alex Example');
    expect(api.profileView).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('img', { name: 'Previous photo' })).toBeInTheDocument();
    expect(screen.getByText('18+')).toBeInTheDocument();
    expect(screen.queryByText('Previous name')).not.toBeInTheDocument();
    api.profileView.mockResolvedValueOnce({
      step: 'history',
      receiptId: 'test-receipt',
      previousName: 'Alex Sample',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Name changed' }));
    await screen.findByText('Alex Sample');
    expect(api.profileView).toHaveBeenLastCalledWith(
      'first',
      { operation: 'history', receiptId: 'test-receipt' },
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Match' }));
    expect(screen.queryByText('Alex Sample')).not.toBeInTheDocument();
    await waitFor(() => expect(finish).toHaveBeenCalledWith('matched'));
    expect(api.profileOutcome).toHaveBeenCalledWith(
      'first',
      expect.objectContaining({ receiptId: 'test-receipt', outcome: 'matched' }),
      expect.anything(),
    );
  });
  it('unmounts on a subject change and cancels on background', async () => {
    const { api, finish, ui, panel } = setup();
    await screen.findByText('Alex Example');
    api.profileView.mockImplementationOnce(() => new Promise(() => {}));
    ui.rerender(panel('second'));
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(api.profileOutcome).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith('cancel');
  });
  it('replaces a changed view and clears when the private view expires, even during a stalled refresh', async () => {
    vi.useFakeTimers();
    const { api, finish, show } = setup();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('Alex Example')).toBeInTheDocument();
    api.profileView.mockResolvedValueOnce({
      ...show,
      receiptId: 'new',
      outputs: [{ output: 'city', value: 'Tacoma' }],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(screen.getByText('Tacoma')).toBeInTheDocument();
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    api.profileView.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13500);
    });
    expect(screen.queryByText('Tacoma')).not.toBeInTheDocument();
    expect(finish).toHaveBeenCalledWith('desk');
  });
});
