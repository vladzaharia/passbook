import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/web/lib/api.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import * as passportSupport from './passport-support.ts';
import { ReviewCard } from './review-card.tsx';
import { ReviewForm } from './review-form.tsx';

installDomShims();
const base = '/api/v1/users/profile-corrections';
const request = {
  caseId: 'current-case',
  revision: 8,
  state: 'pending' as const,
  expiresAt: Date.now() + 600_000,
  reviewUntil: Date.now() + 60_000,
};
const subject = { request, designation: 'unavailable' as const };

function panel() {
  const get = vi.spyOn(api, 'get').mockResolvedValue(subject);
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ ...request, state: 'approved', createdAt: 1 });
  const user = userEvent.setup();
  const view = render(<ReviewCard userId="holder" adminId="reviewer" />);
  return { get, post, user, view };
}

afterEach(() => vi.restoreAllMocks());

describe('private identity review', () => {
  it('requires both checks and submits the exact account and revision', async () => {
    const { get, post, user } = panel();
    expect(get).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(approve).toBeDisabled();
    expect(screen.getByText(request.caseId)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open ID scanner' })).toBeEnabled();
    await user.click(screen.getByRole('combobox'));
    await user.click(screen.getByRole('option', { name: 'Government ID' }));
    expect(screen.queryByRole('button', { name: /Scan US or Canadian/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: '2000-02-29' } });
    fireEvent.change(screen.getByLabelText('Evidence valid until (UTC)'), {
      target: { value: '2030-12-01' },
    });
    await user.click(screen.getByLabelText('I matched the holder to this account'));
    expect(approve).toBeDisabled();
    await user.click(screen.getByLabelText('I checked the original and its printed date'));
    await user.click(approve);
    expect(post).toHaveBeenCalledWith(
      `${base}/current-case/review`,
      expect.anything(),
      {
        expectedRevision: 8,
        expectedUserId: 'holder',
        source: 'government_id',
        decision: 'approve',
        observedDate: '2000-02-29',
        evidenceExpiresAt: Date.parse('2030-12-01'),
        holderMatched: true,
        originalReviewed: true,
      },
      expect.objectContaining({ headers: { 'x-passbook-account': 'reviewer' } }),
    );
    expect(screen.queryByLabelText('Birth date')).toBeNull();
    expect(await screen.findByText('Correction approved')).toBeTruthy();
  });

  it('requires a printed full date before assisted passport capture and clears the checks', async () => {
    vi.spyOn(passportSupport, 'usePassportWorker').mockReturnValue({
      worker: {} as Worker,
      reset: vi.fn(),
    });
    const user = userEvent.setup();
    const post = vi.fn();
    render(
      <ReviewForm
        request={request}
        userId="holder"
        verifyCapture={async () => true}
        submit={post}
      />,
    );
    await user.click(await screen.findByRole('combobox'));
    await user.click(screen.getByRole('option', { name: 'Passport' }));
    const scan = screen.getByRole('button', { name: 'Check passport with consent' });
    expect(scan).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: '2000-02-29' } });
    expect(scan).toBeEnabled();
    const expiry = screen.getByLabelText('Evidence valid until (UTC)');
    fireEvent.change(expiry, { target: { value: '2030-12-01' } });
    await user.click(screen.getByLabelText('I matched the holder to this account'));
    await user.click(screen.getByLabelText('I checked the original and its printed date'));
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
    await user.click(scan);
    await user.click(await screen.findByRole('button', { name: 'Enter manually' }));
    expect(screen.getByLabelText('Birth date')).toHaveValue('2000-02-29');
    expect(screen.getByLabelText('Evidence valid until (UTC)')).toHaveValue('');
    expect(screen.getByLabelText('I matched the holder to this account')).not.toBeChecked();
    expect(screen.getByLabelText('I checked the original and its printed date')).not.toBeChecked();
    await user.click(screen.getByLabelText('I matched the holder to this account'));
    await user.click(screen.getByLabelText('I checked the original and its printed date'));
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('clears in-progress evidence on page hide and ignores a late response', async () => {
    const { get, user } = panel();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.change(await screen.findByLabelText('Birth date'), {
      target: { value: '2000-02-29' },
    });
    fireEvent(window, new Event('pagehide'));
    expect(screen.queryByLabelText('Birth date')).toBeNull();
    let finish!: () => void;
    get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(subject);
        }),
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent(window, new Event('offline'));
    finish();
    await waitFor(() => expect(screen.queryByLabelText('Birth date')).toBeNull());
  });

  it('restricts assignment to an eligible target and obtains a new status', async () => {
    const { get, post, user } = panel();
    get.mockResolvedValueOnce({ designation: 'eligible', request: null });
    get.mockResolvedValueOnce({ designation: 'designated', request: null });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(await screen.findByRole('button', { name: 'Designate for 90 days' }));
    expect(post).toHaveBeenCalledWith(
      `${base}/reviewers`,
      expect.anything(),
      {
        userId: 'holder',
        action: 'designate',
      },
      expect.anything(),
    );
    expect(await screen.findByRole('button', { name: 'Remove reviewer' })).toBeTruthy();
    expect(screen.queryByLabelText('Birth date')).toBeNull();
  });
});
