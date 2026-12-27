import { expect, it, vi } from 'vitest';
import type { ScanTagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { card, image, tag } from '../input/tag-write/compact-type2.test-support.ts';
import { performCompact } from './perform-compact.ts';
import type { PerformContext } from './runner-types.ts';

function setup() {
  const c = card();
  const open = vi.fn(async () => ({ type: 'tag' as const, session: 'session', read: tag }));
  const hold = vi.fn(async () => true);
  const end = vi.fn();
  const startTagJobItem = vi.fn(async () => image());
  const completeTagWrite = vi
    .fn()
    .mockResolvedValue({ state: 'completed', tag: { id: 'issued' }, refusal: null });
  const job: ScanTagJob = {
    id: 'job',
    kind: 'write',
    compact: true,
    state: 'active',
    passTitle: null,
    tagHint: null,
    holderInitials: null,
    binding: 'pass',
    lock: 'none',
    targetCount: 1,
    doneCount: 0,
    requestedByName: 'Issuer',
    expiresAt: 90000,
    takeOver: false,
  };
  const controller = new AbortController();
  const ctx: PerformContext = {
    api: { startTagJobItem, completeTagWrite } as unknown as PerformContext['api'],
    signal: controller.signal,
    id: () => 'operation',
    onHolding: vi.fn(),
  };
  const perform = performCompact({ open, hold, end, relay: () => c.relay });
  return {
    run: () => perform(job, ctx),
    c,
    controller,
    open,
    end,
    startTagJobItem,
    completeTagWrite,
  };
}

it('recovers a lost completion receipt without reopening, rewriting or changing evidence', async () => {
  const f = setup();
  f.completeTagWrite.mockRejectedValueOnce({ status: 0 });
  expect(await f.run()).toEqual({ type: 'written' });
  expect(f.completeTagWrite).toHaveBeenCalledTimes(2);
  expect(f.completeTagWrite.mock.calls[1]?.[1]).toBe(f.completeTagWrite.mock.calls[0]?.[1]);
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.startTagJobItem).toHaveBeenCalledOnce();
  expect(f.c.writes.filter((frame) => frame === 'A20534038891')).toHaveLength(1);
  expect(f.end).toHaveBeenCalledExactlyOnceWith('session');
});

it.each(['explicit refusal', 'cancelled', 'second network failure'] as const)(
  'never opens a second job or resends after %s',
  async (reason) => {
    const f = setup();
    f.completeTagWrite.mockImplementation(async () => {
      if (reason === 'cancelled') f.controller.abort();
      throw { status: reason === 'explicit refusal' ? 409 : 0 };
    });
    expect(await f.run()).toMatchObject({ type: 'failed', session: { kind: 'write', id: 'hold' } });
    expect(f.completeTagWrite).toHaveBeenCalledTimes(reason === 'second network failure' ? 2 : 1);
    expect(f.open).toHaveBeenCalledOnce();
    expect(f.startTagJobItem).toHaveBeenCalledOnce();
    expect(f.end).toHaveBeenCalledOnce();
  },
);
