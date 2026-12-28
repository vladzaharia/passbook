import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StaffProfileView } from '../../../../shared/contracts/scan-profile-view.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { ProfileReview, ProfileReviewFields } from './profile-review.tsx';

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
  it('explains a restored name on demand without repeating it or disclosing intermediate names', async () => {
    const { api } = setup();
    await screen.findByText('Alex Example');
    expect(screen.queryByText('Changed, then restored')).not.toBeInTheDocument();
    api.profileView.mockResolvedValueOnce({
      step: 'history',
      receiptId: 'test-receipt',
      previousName: 'Alex Example',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Name changed' }));
    await screen.findByText('Changed, then restored');
    expect(screen.getAllByText('Alex Example')).toHaveLength(1);
  });
  it('shows distinct Test portraits even after the sample rotation repeats', () => {
    const photos = (current: string, earlier: string[]) => (
      <ProfileReviewFields
        outputs={[{ output: 'portrait', version: current }]}
        earlierPortraits={earlier}
      />
    );
    const { rerender, container } = render(
      photos('sample-4', ['sample-3', 'sample-2', 'sample-1']),
    );
    const sources = () => new Set(Array.from(container.querySelectorAll('img'), (img) => img.src));
    expect(sources().size).toBe(4);
    rerender(photos('sample-9', ['sample-5', 'sample-6', 'sample-2']));
    expect(screen.getAllByRole('img', { name: 'Previous photo' })).toHaveLength(1);
    expect(sources().size).toBe(2);
    rerender(photos('unknown', ['sample-1']));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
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
  it('discards late responses after the device goes offline', async () => {
    vi.useFakeTimers();
    const { api, finish, show } = setup();
    await act(() => vi.advanceTimersByTimeAsync(0));
    let release: (view: StaffProfileView) => void = () => {};
    api.profileView.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await act(() => vi.advanceTimersByTimeAsync(750));
    act(() => window.dispatchEvent(new Event('offline')));
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    await act(async () => release(show));
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(api.profileView).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    expect(finish).toHaveBeenCalledExactlyOnceWith('cancel');
  });

  it('clears the mounted view before another operator can act on the same attempt', async () => {
    const { api, finish, ui } = setup();
    await screen.findByText('Alex Example');
    const next = { ...api, profileView: vi.fn<ScanApi['profileView']>() };
    ui.rerender(
      <StrictMode>
        <ProfileReview api={next} attemptId="first" onFinish={finish} />
      </StrictMode>,
    );
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Match' })).toBeDisabled();
    expect(finish).toHaveBeenCalledWith('cancel');
    expect(next.profileView).not.toHaveBeenCalled();
    expect(api.profileOutcome).not.toHaveBeenCalled();
  });

  it('serializes history with refreshes, keeps unchanged fields, then clears on revocation', async () => {
    vi.useFakeTimers();
    const { api, finish } = setup();
    await act(() => vi.advanceTimersByTimeAsync(0));
    let release: (view: StaffProfileView) => void = () => {};
    api.profileView.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(api.profileView).toHaveBeenCalledTimes(2);
    expect(api.profileView).toHaveBeenLastCalledWith(
      'first',
      { operation: 'refresh', receiptId: 'test-receipt' },
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Name changed' }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(api.profileView).toHaveBeenCalledTimes(2);
    api.profileView.mockResolvedValueOnce({
      step: 'history',
      receiptId: 'test-receipt',
      previousName: 'Alex Sample',
    });
    await act(async () => release({ step: 'unchanged' }));
    expect(screen.getByText('Alex Example')).toBeInTheDocument();
    expect(screen.getByText('Alex Sample')).toBeInTheDocument();
    expect(api.profileView).toHaveBeenCalledTimes(3);
    api.profileView.mockResolvedValueOnce({ step: 'desk' });
    await act(() => vi.advanceTimersByTimeAsync(750));
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    expect(screen.queryByText('Alex Sample')).not.toBeInTheDocument();
    expect(finish).toHaveBeenCalledWith('desk');
    expect(api.profileOutcome).not.toHaveBeenCalled();
  });

  it('aborts a pending refresh before submitting the outcome without reviving the view', async () => {
    vi.useFakeTimers();
    const { api, finish } = setup();
    await act(() => vi.advanceTimersByTimeAsync(0));
    api.profileView.mockImplementationOnce(
      (_id, _body, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    await act(() => vi.advanceTimersByTimeAsync(750));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Match' }));
    });
    expect(finish).toHaveBeenCalledExactlyOnceWith('matched');
    expect(api.profileOutcome).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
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
      await vi.advanceTimersByTimeAsync(750);
    });
    expect(screen.getByText('Tacoma')).toBeInTheDocument();
    expect(screen.queryByText('Alex Example')).not.toBeInTheDocument();
    api.profileView.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14250);
    });
    expect(screen.queryByText('Tacoma')).not.toBeInTheDocument();
    expect(finish).toHaveBeenCalledWith('desk');
  });
});
