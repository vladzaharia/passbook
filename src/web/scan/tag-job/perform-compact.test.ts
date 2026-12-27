import { expect, it, vi } from 'vitest';
import type { ScanTagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { card, image, tag } from '../input/tag-write/compact-type2.test-support.ts';
import { programCompact } from '../input/tag-write/compact-type2.ts';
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

it('sends the held predecessor once and completes only with its verified successor', async () => {
  const f = setup();
  const read = await programCompact(tag, image(), f.c.relay);
  f.c.writes.length = 0;
  f.open.mockResolvedValueOnce({ type: 'tag', session: 'session', read });
  const successor = image(1, 2);
  expect(successor.payload).not.toEqual(read.ndef);
  f.startTagJobItem.mockResolvedValueOnce(successor);
  expect(await f.run()).toEqual({ type: 'written' });
  expect(f.startTagJobItem).toHaveBeenCalledExactlyOnceWith('job', {
    compact: true,
    idem: 'operation',
    read,
  });
  expect(f.completeTagWrite.mock.calls[0]?.[1].readback).toMatchObject({
    ndef: successor.payload,
    record: { bytes: successor.record?.bytes },
  });
  expect(f.end).toHaveBeenCalledExactlyOnceWith('session');
});

it('rejects malformed or partial captures before requesting a hold', async () => {
  const f = setup();
  const read = await programCompact(tag, image(), f.c.relay);
  f.c.writes.length = 0;
  for (const initial of [
    { ...read, incomplete: true },
    { ...read, record: undefined },
    { ...read, ndef: undefined },
    { ...read, ndef: { type: 'T' as const, value: read.ndef?.value ?? '' } },
    { ...read, ndef: { type: 'U' as const, value: 'https://passbook.mobile/t/short' } },
    { ...read, record: { state: 'malformed' as const, location: 'type2' as const } },
    {
      ...read,
      record: { state: 'present' as const, location: 'type2' as const, bytes: 'invalid' },
    },
  ]) {
    f.open.mockResolvedValueOnce({ type: 'tag', session: 'session', read: initial });
    expect(await f.run()).toEqual({ type: 'failed', code: 'TAG_JOB_MISMATCH' });
  }
  expect(f.startTagJobItem).not.toHaveBeenCalled();
  expect(f.completeTagWrite).not.toHaveBeenCalled();
  expect(f.c.writes).toHaveLength(0);
  expect(f.end).toHaveBeenCalledTimes(7);
});

it('does not write or complete if the held old bytes change during authorization', async () => {
  const f = setup();
  const read = await programCompact(tag, image(), f.c.relay);
  f.c.writes.length = 0;
  f.open.mockResolvedValueOnce({ type: 'tag', session: 'session', read });
  f.startTagJobItem.mockImplementationOnce(async () => {
    f.c.data[158] = 0;
    return image(1, 2);
  });
  expect(await f.run()).toMatchObject({ type: 'failed', code: 'TAG_READBACK_MISMATCH' });
  expect(f.completeTagWrite).not.toHaveBeenCalled();
  expect(f.c.writes).toHaveLength(0);
  expect(f.end).toHaveBeenCalledOnce();
});
