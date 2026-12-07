import { describe, expect, it, vi } from 'vitest';
import type { PassNoteSyncResult } from '../../../shared/contracts/scan-history.ts';
import { createNoteQueue } from './note-queue.ts';
import { createMemoryKeyValue } from './wipe.ts';

const NOTE = { id: 'n', at: 0, body: 'b', by: 'x', own: true, edited: false };
const saved = (keys: string[]): PassNoteSyncResult => ({
  items: keys.map((k) => ({ status: 'saved' as const, idempotencyKey: k, note: NOTE })),
});

function setup(
  syncNotes: (body: { items: { idempotencyKey: string }[] }) => Promise<PassNoteSyncResult>,
) {
  let n = 0;
  let staff: string | null = 'A';
  const store = createMemoryKeyValue<unknown>();
  const q = createNoteQueue({
    store,
    api: { syncNotes: vi.fn(syncNotes) as never },
    clock: { now: () => ++n },
    ids: { id: () => `k${++n}` },
    staffId: () => staff,
  });
  return {
    q,
    store,
    as: (id: string | null) => {
      staff = id;
    },
  };
}

describe('person note queue: add during a flush and authors', () => {
  it('keeps a note added while a flush is in flight', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const t = setup(async (body) => {
      await gate;
      return saved(body.items.map((i) => i.idempotencyKey));
    });
    await t.q.add({ passId: 'P1' }, 'one');
    const flushing = t.q.flush();
    await Promise.resolve();
    const lateKey = await Promise.all([
      t.q.add({ passId: 'P2' }, 'late'),
      t.q.add({ code: 'ABC', method: 'manual' }, 'late code'),
    ]);
    release();
    await flushing;
    expect(lateKey).toHaveLength(2);
    expect(await t.q.pending()).toBe(2);
  });

  it('sends only the current author notes; the others wait for their own session', async () => {
    const sent: string[][] = [];
    const t = setup(async (body) => {
      const keys = body.items.map((i) => i.idempotencyKey);
      sent.push(keys);
      return saved(keys);
    });
    const a = await t.q.add({ passId: 'P1' }, 'from A');
    t.as('B');
    const b = await t.q.add({ passId: 'P2' }, 'from B');
    await t.q.flush();
    expect(sent).toEqual([[b]]);
    expect(await t.q.pending()).toBe(1);
    t.as('A');
    await t.q.flush();
    expect(sent).toEqual([[b], [a]]);
    expect(await t.q.pending()).toBe(0);
  });

  it('clear drops pass notes and code notes alike (sign-out wipe)', async () => {
    const t = setup(async () => {
      throw new Error('offline');
    });
    await t.q.add({ passId: 'P1' }, 'one');
    await t.q.add({ code: 'ABC', method: 'manual' }, 'two');
    await t.q.clear();
    expect(await t.q.pending()).toBe(0);
    expect(await t.store.get('notes')).toEqual([]);
  });
});
