import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { adapter } from './entities/session-status.ts';

describe('session-status adapter', () => {
  it('reads the cached session lists with their status and change time', () => {
    const qc = new QueryClient();
    qc.setQueryData(['admin', 'scanning', 'sessions', 'list', 'o1', true], {
      pages: [{ items: [{ id: 's1', orgId: 'o1', status: 'paused', updatedAt: 9000 }] }],
    });
    expect(adapter.read(qc, { orgId: 'o1' }).map((r) => [r.status, r.updatedAt])).toEqual([
      ['paused', 9000],
    ]);
  });
});
