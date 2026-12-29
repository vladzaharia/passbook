import { describe, expect, it } from 'vitest';
import { activeMarker, type JournalChange, validateHead } from './journal.ts';
import { createMemoryQueueStore, type StoredRow } from './queue-store.ts';
import { syncQueue } from './sync.ts';
import { createMemoryKeyValue } from './wipe.ts';

describe('active journal allocation', () => {
  it('holds later compact reads behind a gap while draining ordinary scans', async () => {
    const rows = createMemoryKeyValue<StoredRow>();
    const queue = createMemoryQueueStore(rows);
    const tag = {
      recordId: 'tag',
      entryHash: 'entry',
      sealed: 'sealed',
      generation: 2,
      sequence: 1,
      stamp: { asOf: 1, validUntil: 9, sig: 'first' },
    };
    const first = {
      key: 'first',
      scannerId: 's',
      clientTs: 1,
      tail: '',
      door: 'listed',
      method: 'nfc',
      tag,
    } as const;
    await rows.set(first.key, first);
    await rows.set('second', {
      ...first,
      key: 'second',
      clientTs: 2,
      tag: { ...tag, sequence: 2, stamp: { ...tag.stamp, sig: 'second' } },
    });
    await queue.add({
      key: 'code',
      scannerId: 's',
      method: 'camera',
      clientTs: 3,
      code: 'ordinary',
      door: 'listed',
    });
    const result = await syncQueue(
      {
        batch: async ({ items }) => ({
          items: items.map(({ idempotencyKey }) => ({
            idempotencyKey,
            outcome: {} as never,
            ...(idempotencyKey === 'first'
              ? {
                  tag: {
                    disposition: 'gap' as const,
                    sequence: 1,
                    decidedLevel: null,
                    sunCheck: null,
                  },
                }
              : {}),
          })),
        }),
      },
      queue,
      null,
    );
    expect(result).toEqual({ done: 1, conflicts: 0 });
    expect((await queue.all()).map((row) => row.key)).toEqual(['first', 'second']);
  });

  it('rejects a tap sealed before another tab marked its generation disputed', () => {
    const previous = { generation: 2, sequence: 1, floor: 1 };
    const change = {
      namespace: 'nfc:reader',
      previous,
      next: { generation: 2, sequence: 2, floor: 2 },
      row: { clientTs: 2 },
      now: 2,
      marker: 'pass',
      usableUntil: 3,
    } as JournalChange;
    expect(validateHead(previous, change)).toBe(true);
    expect(validateHead({ ...previous, blocked: true }, change)).toBe(false);
  });
  const leased = { namespace: 'unit:reader:visit', unitId: 'visit' } as JournalChange;
  it('refuses a lost or superseded unit while preserving the installed unit', () => {
    expect(activeMarker(leased)).toBe(false);
    expect(activeMarker(leased, { id: 'other' })).toBe(false);
    expect(activeMarker(leased, { id: 'visit' })).toBe(true);
    expect(activeMarker({ ...leased, unitId: undefined }, { id: 'visit' })).toBe(false);
    expect(activeMarker({ ...leased, unitId: 'other' }, { id: 'other' })).toBe(false);
  });
  it('never substitutes a different roster or a unit marker', () => {
    const roster = { namespace: 'reader', downloadId: 'roster' } as JournalChange;
    expect(activeMarker(roster, { id: 'roster' })).toBe(true);
    expect(activeMarker(roster, { id: 'other' })).toBe(false);
    expect(activeMarker({ ...leased, downloadId: 'roster' }, { id: 'visit' })).toBe(false);
  });
});
