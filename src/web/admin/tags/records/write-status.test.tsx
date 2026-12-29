import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/web/lib/api.ts';
import '@/web/lib/test-utils.tsx';
import { WriteStatus } from './write-status.tsx';

const job = {
  id: 'job1',
  mode: 'test',
  kind: 'write',
  binding: 'pass',
  lock: 'none',
  targetCount: 1,
  doneCount: 0,
  passId: 'pass1',
  state: 'pending',
} as const;
afterEach(() => vi.restoreAllMocks());
it('shows pending and queries the Test organization', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue(job as never);
  render(<WriteStatus orgId="o1" jobId="job1" recordId="record1" />);
  expect(await screen.findByText('Waiting for scanner')).toBeVisible();
  expect(get).toHaveBeenCalledWith(
    '/api/v1/nfc/tag-jobs/job1',
    expect.anything(),
    expect.objectContaining({ query: { orgId: 'o1' } }),
  );
});
it('reports completed count without claiming activation', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ ...job, state: 'done', doneCount: 1 } as never);
  render(<WriteStatus orgId="o1" jobId="job1" recordId="record1" />);
  expect(await screen.findByText('Completed · 1 of 1')).toBeVisible();
  expect(screen.getByText('Record activation not confirmed.')).toBeVisible();
});
it('rejects another job and inconsistent completion', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({ ...job, id: 'other', state: 'done', doneCount: 1 } as never)
    .mockResolvedValueOnce({ ...job, state: 'done' } as never);
  const user = userEvent.setup();
  render(<WriteStatus orgId="o1" jobId="job1" recordId="record1" />);
  expect(await screen.findByText('Job does not match')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Check again' }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Job does not match')).toBeVisible();
});
it('shows expiry and retries unavailable status without retaining earlier state', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ ...job, state: 'expired' } as never)
    .mockRejectedValueOnce(new Error('forbidden'));
  const user = userEvent.setup();
  render(<WriteStatus orgId="o1" jobId="job1" recordId="record1" />);
  expect(await screen.findByText('Expired')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByText('Unavailable')).toBeVisible();
  expect(screen.queryByText('Expired')).toBeNull();
});
it('discards an old organization response and aborts on close', async () => {
  let resolve!: (value: never) => void;
  const get = vi
    .spyOn(api, 'get')
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    )
    .mockRejectedValueOnce(new Error('forbidden'));
  const view = render(<WriteStatus orgId="o1" jobId="job1" recordId="record1" />);
  const signal = get.mock.calls[0]?.[2]?.signal;
  view.rerender(<WriteStatus orgId="o2" jobId="job1" recordId="record1" />);
  expect(signal?.aborted).toBe(true);
  resolve({ ...job, state: 'done', doneCount: 1 } as never);
  expect(await screen.findByText('Unavailable')).toBeVisible();
  expect(screen.queryByText('Completed · 1 of 1')).toBeNull();
  const next = get.mock.calls[1]?.[2]?.signal;
  view.unmount();
  expect(next?.aborted).toBe(true);
});

it('verifies only the matching active compact record', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({
      ...job,
      state: 'done',
      doneCount: 1,
      compact: true,
      recordId: 'other',
    } as never)
    .mockResolvedValueOnce({
      ...job,
      state: 'done',
      doneCount: 1,
      compact: true,
      recordId: 'record1',
    } as never);
  const user = userEvent.setup();
  render(<WriteStatus orgId="o1" jobId="job1" recordId="record1" />);
  expect(await screen.findByText('Completed · 1 of 1')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Check again' }));
  expect(await screen.findByText('Record active · 1 of 1')).toBeVisible();
});
