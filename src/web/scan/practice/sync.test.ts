import { describe, expect, it } from 'vitest';
import type { PracticeProgressUpdate } from '../../../shared/contracts/scan-practice.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { createProgressSync, isRetryable, type QueuedUpdate } from './sync.ts';

const u = (n: number): PracticeProgressUpdate => ({
  kind: 'step_done',
  round: 'scanner',
  step: n === 1 ? 'scanner.start' : 'scanner.green',
});

function setup() {
  const sent: PracticeProgressUpdate[] = [];
  const state = { fail: null as unknown };
  const kv = createMemoryKeyValue<QueuedUpdate>();
  const sync = createProgressSync({
    kv,
    now: () => 5,
    api: {
      sendUpdate: async (x) => {
        if (state.fail) throw state.fail;
        sent.push(x);
      },
    },
  });
  return { sent, state, sync };
}

describe('progress sync', () => {
  it('sends at once when online', async () => {
    const { sent, sync } = setup();
    await sync.send(u(1));
    expect(sent).toEqual([u(1)]);
    expect(await sync.pending()).toBe(0);
  });
  it('queues offline, keeps order, flushes on reconnect', async () => {
    const { sent, state, sync } = setup();
    state.fail = new TypeError('offline');
    await sync.send(u(1));
    await sync.send(u(2));
    expect(sent).toEqual([]);
    expect(await sync.pending()).toBe(2);
    state.fail = null;
    await sync.flush();
    expect(sent).toEqual([u(1), u(2)]);
    expect(await sync.pending()).toBe(0);
  });
  it('keeps the queue on a 503 and drops an update the server refuses', async () => {
    const { sent, state, sync } = setup();
    state.fail = { status: 503 };
    await sync.send(u(1));
    expect(await sync.pending()).toBe(1);
    state.fail = { status: 400 };
    await sync.flush();
    expect(await sync.pending()).toBe(0);
    expect(sent).toEqual([]);
  });
  it('classifies failures', () => {
    expect(isRetryable(new Error('x'))).toBe(true);
    expect(isRetryable({ status: 429 })).toBe(true);
    expect(isRetryable({ status: 404 })).toBe(false);
  });
});
