import { describe, expect, it, vi } from 'vitest';
import { tagJobCalls } from './api.ts';

const body = { idem: 'i1' } as never;

describe('startTagJobItem', () => {
  it('resends once with the same body after a network failure', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce({ status: 0, code: 'network' })
      .mockResolvedValueOnce({ id: 'w' });
    await expect(tagJobCalls(request as never).startTagJobItem('j', body)).resolves.toEqual({
      id: 'w',
      resent: true,
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[3]).toBe(request.mock.calls[0]?.[3]);
  });
  it('does not mark a normal start as resent', async () => {
    const request = vi.fn().mockResolvedValue({ id: 'w' });
    await expect(tagJobCalls(request as never).startTagJobItem('j', body)).resolves.toEqual({
      id: 'w',
    });
  });
  it('never resends on an HTTP error', async () => {
    const request = vi.fn().mockRejectedValue({ status: 409 });
    await expect(tagJobCalls(request as never).startTagJobItem('j', body)).rejects.toMatchObject({
      status: 409,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('gives up after one resend', async () => {
    const request = vi.fn().mockRejectedValue({ status: 0 });
    await expect(tagJobCalls(request as never).startTagJobItem('j', body)).rejects.toMatchObject({
      status: 0,
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
});
