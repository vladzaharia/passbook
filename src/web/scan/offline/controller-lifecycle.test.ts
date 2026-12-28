import { expect, it, vi } from 'vitest';
import { createOfflineController } from './controller.ts';
import { createMemoryQueueStore } from './queue-store.ts';
import { createRosterStore } from './roster.ts';
import { createMemoryKeyValue } from './wipe.ts';

function setup() {
  const meta = createMemoryKeyValue<number>();
  const roster = createRosterStore(createMemoryKeyValue(), createMemoryKeyValue());
  const queue = createMemoryQueueStore(createMemoryKeyValue());
  const emit = { outcome: vi.fn(), queue: vi.fn(), status: vi.fn() };
  const controller = createOfflineController({
    mode: 'list',
    scannerId: 'scanner',
    api: { roster: vi.fn(), batch: vi.fn() },
    queue,
    roster,
    meta,
    clock: { now: () => 0, setTimeout: vi.fn(), clearTimeout: vi.fn() },
    online: () => false,
    scope: () => 'session:1',
    timeZone: () => 'UTC',
    counts: () => null,
    emit,
  });
  return { controller, meta, roster, queue, emit };
}

it('stops after the pending conflict count read when the session closes its database', async () => {
  const { controller, meta, roster, emit } = setup();
  const readCount = vi.spyOn(meta, 'get');
  const readRoster = vi.spyOn(roster, 'meta');
  const starting = controller.start();
  expect(readCount).toHaveBeenCalledWith('conflicts');
  controller.dispose();
  readRoster.mockRejectedValue(new DOMException('Database closing', 'InvalidStateError'));
  await starting;
  expect(readRoster).not.toHaveBeenCalled();
  expect(emit.status).not.toHaveBeenCalled();
});

it('does not publish stale status or open a queue transaction after disposal', async () => {
  const { controller, roster, queue, emit } = setup();
  vi.spyOn(roster, 'meta').mockResolvedValue(null);
  const readQueue = vi.spyOn(queue, 'all');
  const starting = controller.start();
  await Promise.resolve();
  expect(roster.meta).toHaveBeenCalled();
  controller.dispose();
  await starting;
  expect(emit.status).not.toHaveBeenCalled();
  expect(readQueue).not.toHaveBeenCalled();
});

it('propagates a storage failure from a live controller', async () => {
  const { controller, roster } = setup();
  const error = new DOMException('Database unavailable', 'InvalidStateError');
  vi.spyOn(roster, 'meta').mockRejectedValue(error);
  await expect(controller.start()).rejects.toBe(error);
});
