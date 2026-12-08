import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api.ts', () => ({ api: { post, action: vi.fn() } }));

const { makeKit } = await import('./practice-api.ts');

describe('makeKit', () => {
  beforeEach(() => post.mockReset());

  it('sends one request when the same kit is asked for twice at once', async () => {
    post.mockResolvedValue({ pieces: { template: { kind: 'template', id: 't1' } } });
    const [a, b] = await Promise.all([
      makeKit('o1', 'design-a-pass', ['template']),
      makeKit('o1', 'design-a-pass', ['template']),
    ]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ template: 't1' });
    expect(b).toEqual({ template: 't1' });
  });

  it('asks again once the first request has settled', async () => {
    post.mockResolvedValue({ pieces: { template: { kind: 'template', id: 't1' } } });
    await makeKit('o1', 'design-a-pass', ['template']);
    await makeKit('o1', 'design-a-pass', ['template']);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('asks again after a failed request', async () => {
    post.mockRejectedValueOnce(new Error('409'));
    await expect(makeKit('o1', 'design-a-pass', ['template'])).rejects.toThrow('409');
    post.mockResolvedValue({ pieces: { template: { kind: 'template', id: 't1' } } });
    await expect(makeKit('o1', 'design-a-pass', ['template'])).resolves.toEqual({ template: 't1' });
  });
});
