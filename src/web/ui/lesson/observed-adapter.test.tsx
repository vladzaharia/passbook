import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adapter as broadcast } from './entities/broadcast.ts';
import { adapter as messageRule } from './entities/message-rule.ts';
import { adapter as passAction } from './entities/pass-action.ts';

const scope = { orgId: 'o1' };
const calls: string[] = [];
let qc: QueryClient;

beforeEach(() => {
  calls.length = 0;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({ items: [{ id: 'x1', type: 'edit', state: null, at: 5 }] }),
        { headers: { 'content-type': 'application/json' } },
      );
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('server-observed adapters', () => {
  it.each([
    [passAction, 'manage-a-pass', 'pass-action'],
    [broadcast, 'send-messages', 'broadcast'],
    [messageRule, 'send-messages', 'message-rule'],
  ] as const)('asks the server for its own lesson and kind', async (adapter, lessonId, kind) => {
    const rows = await adapter.refresh(qc, scope);
    expect(rows.map((r) => r.id)).toEqual(['x1']);
    expect(calls[0]).toContain('/practice/observed');
    expect(calls[0]).toContain(`lessonId=${lessonId}`);
    expect(calls[0]).toContain(`kind=${kind}`);
    expect(calls[0]).toContain('orgId=o1');
  });

  it('never counts a row the feature cache holds, only what the server observed', () => {
    qc.setQueryData(['passes', 'list'], { items: [{ id: 'p1', type: 'edit' }] });
    qc.setQueryData(['broadcasts', 'list'], { items: [{ id: 'b1', type: 'message' }] });
    for (const a of [passAction, broadcast, messageRule]) expect(a.read(qc, scope)).toEqual([]);
  });

  it('reads the server rows after a refresh', async () => {
    await passAction.refresh(qc, scope);
    expect(passAction.read(qc, scope).map((r) => r.id)).toEqual(['x1']);
  });
});
