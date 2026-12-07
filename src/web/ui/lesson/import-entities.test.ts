import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importKeys } from '../../admin/passes/import/api.ts';
import { adapter as importPass } from './entities/import-pass.ts';
import { adapter as passImport, startImports } from './entities/pass-import.ts';

const scope = { orgId: 'o1' };
const NOW = 1_000_000;
const imp = (id: string, createdAt: number, state = 'done', extra: object = {}) => ({
  id,
  createdAt,
  state,
  progress: { created: 3 },
  ...extra,
});
const pass = (id: string, createdAt: number) => ({
  id,
  orgId: 'o1',
  templateId: 't1',
  templateVersion: '1',
  identityId: 'idn1',
  serial: id,
  title: null,
  subtitle: null,
  externalId: null,
  status: 'active',
  version: 1,
  connectionId: null,
  syncErrorCode: null,
  holderEmail: null,
  holderState: 'unassigned',
  ownerUserId: null,
  modifiedAt: createdAt,
  createdAt,
});

let qc: QueryClient;
let passes: unknown[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  passes = [pass('b', 2), pass('a', 1), pass('c', 3)];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      const body =
        url.searchParams.get('importId') === 'i-new'
          ? { items: passes, nextCursor: null }
          : { items: [], nextCursor: null };
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  startImports(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pass-import adapter', () => {
  it('counts only Test imports of this organization made since the start', () => {
    qc.setQueryData(importKeys.detail('i-old', 'o1', 'test'), imp('i-old', NOW - 120_000));
    qc.setQueryData(importKeys.detail('i-new', 'o1', 'test'), imp('i-new', NOW));
    qc.setQueryData(importKeys.detail('i-live', 'o1', 'live'), imp('i-live', NOW));
    qc.setQueryData(importKeys.detail('i-other', 'o2', 'test'), imp('i-other', NOW));
    expect(passImport.read(qc, scope).map((r) => r.id)).toEqual(['i-new']);
  });

  it('admits an earlier import on a resumed lesson, and reads an undone one', () => {
    qc.setQueryData(
      importKeys.detail('i-old', 'o1', 'test'),
      imp('i-old', NOW - 120_000, 'done', { undo: { state: 'done' } }),
    );
    expect(passImport.read(qc, scope)).toEqual([]);
    startImports(true);
    expect(passImport.read(qc, scope)).toMatchObject([{ id: 'i-old', undone: true }]);
  });
});

describe('import-pass adapter', () => {
  it('lists the passes of a finished import, oldest first, with their slots', async () => {
    qc.setQueryData(importKeys.detail('i-new', 'o1', 'test'), imp('i-new', NOW));
    const rows = await importPass.refresh(qc, scope);
    expect(rows.map((r) => [r.id, r.slot])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    expect(importPass.read(qc, scope)).toHaveLength(3);
  });

  it('reads no passes of an import still running or already undone', async () => {
    qc.setQueryData(importKeys.detail('i-new', 'o1', 'test'), imp('i-new', NOW, 'committing'));
    expect(await importPass.refresh(qc, scope)).toEqual([]);
    qc.setQueryData(
      importKeys.detail('i-new', 'o1', 'test'),
      imp('i-new', NOW, 'done', { undo: { state: 'done' } }),
    );
    expect(await importPass.refresh(qc, scope)).toEqual([]);
  });
});
