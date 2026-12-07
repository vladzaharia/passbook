import { describe, expect, it, vi } from 'vitest';
import type { PassNoteSyncResult } from '../../../shared/contracts/scan-history.ts';
import { createNoteQueue } from './note-queue.ts';
import { createMemoryKeyValue } from './wipe.ts';

const NOTE = { id: 'n', at: 0, body: 'b', by: 'x', own: true, edited: false };

function setup(answer: (keys: string[]) => PassNoteSyncResult) {
  let now = 1000;
  let n = 0;
  const store = createMemoryKeyValue<unknown>();
  const syncNotes = vi.fn(async (body: { items: { idempotencyKey: string }[] }) =>
    answer(body.items.map((i) => i.idempotencyKey)),
  );
  const dropped = vi.fn();
  const q = createNoteQueue({
    store,
    api: { syncNotes: syncNotes as never },
    clock: { now: () => now },
    ids: { id: () => `k${++n}` },
    dropped,
  });
  return {
    q,
    syncNotes,
    dropped,
    advance: (ms: number) => {
      now += ms;
    },
    store,
  };
}

describe('person note queue', () => {
  it('resends only the limited items after retryAfterMs; saved ones never', async () => {
    const t = setup((keys) => ({
      items: keys.map((k, i) =>
        i === 0
          ? { status: 'saved' as const, idempotencyKey: k, note: NOTE }
          : { status: 'limited' as const, idempotencyKey: k },
      ),
      retryAfterMs: 5000,
    }));
    await t.q.add({ passId: 'P1' }, 'one');
    await t.q.add({ passId: 'P2' }, 'two');
    await t.q.flush();
    expect(t.syncNotes.mock.calls[0]?.[0].items).toHaveLength(2);
    expect(await t.q.pending()).toBe(1);
    await t.q.flush();
    expect(t.syncNotes).toHaveBeenCalledTimes(1);
    t.advance(5000);
    await t.q.flush();
    const second = t.syncNotes.mock.calls[1]?.[0].items.map((i) => i.idempotencyKey);
    expect(second).toEqual(['k2']);
  });

  it('a dropped item leaves the queue and is reported by code', async () => {
    const t = setup((keys) => ({
      items: keys.map((k) => ({
        status: 'dropped' as const,
        idempotencyKey: k,
        code: 'NOTE_TARGET' as const,
      })),
    }));
    await t.q.add({ passId: 'P1' }, 'one');
    await t.q.flush();
    expect(await t.q.pending()).toBe(0);
    expect(t.dropped).toHaveBeenCalledWith('NOTE_TARGET');
  });

  it('keeps everything when the call fails, and survives a reload for pass notes', async () => {
    const t = setup(() => {
      throw new Error('offline');
    });
    await t.q.add({ passId: 'P1' }, 'one');
    await t.q.add({ code: 'ABC', method: 'manual' }, 'two');
    await t.q.flush();
    expect(await t.q.pending()).toBe(2);
    const again = createNoteQueue({
      store: t.store,
      api: { syncNotes: vi.fn() as never },
      clock: { now: () => 1 },
      ids: { id: () => 'z' },
    });
    expect(await again.pending()).toBe(1);
  });

  it('sends at most 50 per call', async () => {
    const t = setup((keys) => ({
      items: keys.map((k) => ({ status: 'saved' as const, idempotencyKey: k, note: NOTE })),
    }));
    for (let i = 0; i < 52; i++) await t.q.add({ passId: 'P' }, 'x');
    await t.q.flush();
    expect(t.syncNotes.mock.calls[0]?.[0].items).toHaveLength(50);
    expect(await t.q.pending()).toBe(2);
  });
});
