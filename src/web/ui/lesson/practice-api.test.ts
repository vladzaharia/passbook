import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';

const post = vi.fn();
vi.mock('../../lib/api.ts', () => ({
  api: { post: (...a: unknown[]) => post(...a), action: vi.fn() },
}));

const { kitRetry, makeKit } = await import('./practice-api.ts');
const conflict = () => new ApiError({ status: 409, code: 'PRACTICE_CONFLICT' });

afterEach(() => post.mockReset());

describe('makeKit retry', () => {
  it('waits before its one retry, then returns the kit', async () => {
    const sleep = vi.spyOn(kitRetry, 'sleep').mockResolvedValue(undefined);
    post.mockRejectedValueOnce(conflict()).mockResolvedValueOnce({ pieces: { a: { id: 'x' } } });
    await expect(makeKit('o1', 'l1', ['a'])).resolves.toEqual({ a: 'x' });
    expect(sleep).toHaveBeenCalledWith(250);
    expect(post).toHaveBeenCalledTimes(2);
    sleep.mockRestore();
  });

  it('retries once only', async () => {
    const sleep = vi.spyOn(kitRetry, 'sleep').mockResolvedValue(undefined);
    post.mockRejectedValue(conflict());
    await expect(makeKit('o1', 'l1', ['a'])).rejects.toBeInstanceOf(ApiError);
    expect(post).toHaveBeenCalledTimes(2);
    sleep.mockRestore();
  });
});
