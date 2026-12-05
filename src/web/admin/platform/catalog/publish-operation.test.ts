import { describe, expect, it } from 'vitest';
import type { CatalogPublishStatus } from '@/shared/contracts/catalog-publish.ts';
import { publishOperation } from './publish-queries.ts';

const run = (over: Partial<CatalogPublishStatus>): CatalogPublishStatus => ({
  runId: 'r1',
  version: 2,
  kind: 'publish',
  status: 'failed',
  movePrices: 'none',
  noticeDays: 7,
  presetsTotal: 8,
  presetsDone: 3,
  current: 'Admit One',
  orgsMoved: 2,
  notices: 0,
  errorCode: 'X',
  startedAt: 1,
  finishedAt: null,
  ...over,
});

describe('publishOperation', () => {
  it('keeps the finished plans of a run that stopped part way', () => {
    const op = publishOperation(run({}));
    expect(op.status).toBe('failed');
    expect(op.steps[0]).toMatchObject({ state: 'failed', done: 3, total: 8 });
    expect(op.error?.retryable).toBe(true);
  });

  it('reads a done run as succeeded', () => {
    const op = publishOperation(run({ status: 'done', presetsDone: 8, errorCode: null }));
    expect(op.status).toBe('succeeded');
    expect(op.steps[0]).toMatchObject({ state: 'done', done: 8, total: 8 });
  });
});
