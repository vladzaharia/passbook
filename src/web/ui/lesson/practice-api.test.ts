import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';

const post = vi.fn();
vi.mock('../../lib/api.ts', () => ({
  api: { post: (...a: unknown[]) => post(...a), action: vi.fn() },
}));

const { kitRetry, makeKit } = await import('./practice-api.ts');
const conflict = () => new ApiError({ status: 409, code: 'PRACTICE_CONFLICT' });
const kit = { pieces: { template: { kind: 'template', id: 't1' } } };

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

describe('makeKit sharing', () => {
  it('sends one request when the same kit is asked for twice at once', async () => {
    post.mockResolvedValue(kit);
    const [a, b] = await Promise.all([
      makeKit('o1', 'design-a-pass', ['template']),
      makeKit('o1', 'design-a-pass', ['template']),
    ]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ template: 't1' });
    expect(b).toEqual({ template: 't1' });
  });

  it('asks again once the first request has settled', async () => {
    post.mockResolvedValue(kit);
    await makeKit('o1', 'design-a-pass', ['template']);
    await makeKit('o1', 'design-a-pass', ['template']);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('asks again after a failed request', async () => {
    post.mockRejectedValueOnce(new Error('boom'));
    await expect(makeKit('o1', 'design-a-pass', ['template'])).rejects.toThrow('boom');
    post.mockResolvedValue(kit);
    await expect(makeKit('o1', 'design-a-pass', ['template'])).resolves.toEqual({ template: 't1' });
  });
});
