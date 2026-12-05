import { describe, expect, it, vi } from 'vitest';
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
  it('sends a row added during a flush in the same flush', async () => {
    const sent: PracticeProgressUpdate[] = [];
    const gate = { release: () => {} };
    const sync = createProgressSync({
      kv: createMemoryKeyValue<QueuedUpdate>(),
      now: () => 5,
      api: {
        sendUpdate: async (x) => {
          if (sent.length === 0) await new Promise<void>((r) => (gate.release = r));
          sent.push(x);
        },
      },
    });
    const first = sync.send(u(1));
    await vi.waitFor(() => expect(gate.release).not.toBeUndefined());
    const second = sync.send(u(2));
    await new Promise((r) => setTimeout(r, 0));
    gate.release();
    await Promise.all([first, second]);
    expect(sent).toEqual([u(1), u(2)]);
    expect(await sync.pending()).toBe(0);
  });
  it('gives concurrent sends their own rows and drops an exact repeat', async () => {
    const { state, sync } = setup();
    state.fail = { status: 503 };
    await Promise.all([sync.send(u(1)), sync.send(u(2)), sync.send(u(1))]);
    expect(await sync.pending()).toBe(2);
  });
  it('keeps a row on 401 and 403 and logs a code; logs a dropped row', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { sent, state, sync } = setup();
    state.fail = { status: 401 };
    await sync.send(u(1));
    state.fail = { status: 403 };
    await sync.flush();
    expect(await sync.pending()).toBe(1);
    expect(log).toHaveBeenCalledWith('scan.practice_sync_unauthorized', { status: 403 });
    state.fail = { status: 400 };
    await sync.flush();
    expect(log).toHaveBeenCalledWith('scan.practice_update_dropped', {
      status: 400,
      kind: 'step_done',
    });
    state.fail = null;
    await sync.send(u(2));
    expect(sent).toEqual([u(2)]);
    log.mockRestore();
  });
  it('keeps a second run_start queued behind the first', async () => {
    const { state, sync } = setup();
    state.fail = { status: 503 };
    const start: PracticeProgressUpdate = { kind: 'run_start', round: 'scanner', run: 'round' };
    await sync.send(start);
    await sync.send(start);
    expect(await sync.pending()).toBe(2);
  });
  it('sends a row only for the staff member it was made for', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sent: PracticeProgressUpdate[] = [];
    const who = { id: 'a' as string | undefined };
    const state = { fail: false };
    const sync = createProgressSync({
      kv: createMemoryKeyValue<QueuedUpdate>(),
      now: () => 5,
      staffId: () => who.id,
      api: {
        sendUpdate: async (x) => {
          if (state.fail) throw { status: 401 };
          sent.push(x);
        },
      },
    });
    state.fail = true;
    await sync.send(u(1));
    state.fail = false;
    who.id = 'b';
    await sync.send(u(2));
    expect(sent).toEqual([u(2)]);
    expect(await sync.pending()).toBe(1);
    who.id = 'a';
    await sync.flush();
    expect(sent).toEqual([u(2), u(1)]);
    log.mockRestore();
  });
});
