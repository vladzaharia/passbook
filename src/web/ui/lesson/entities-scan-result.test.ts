import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { adapter } from './entities/scan-result.ts';

const get = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api.ts', () => ({ api: { get } }));

const record = (id: string, actor: { type: 'scanner' | 'user'; id: string }) => ({
  id,
  orgId: 'o1',
  actor,
});

describe('scan-result adapter', () => {
  it('names the person who made each scan, and nobody for a scanner', async () => {
    get.mockResolvedValue({
      items: [
        record('s1', { type: 'user', id: 'u1' }),
        record('s2', { type: 'scanner', id: 'dev1' }),
      ],
      nextCursor: null,
    });
    const rows = await adapter.refresh(new QueryClient(), { orgId: 'o1' });
    expect(rows.map((r) => [r.id, r.actorUserId])).toEqual([
      ['s1', 'u1'],
      ['s2', null],
    ]);
  });
});
