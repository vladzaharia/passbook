import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from './state.ts';
import { harness, ok, problem, queueOf } from './switch.test-support.ts';
import { believe, typeCalls } from './switch.ts';

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  errors = vi.spyOn(globalThis.console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  believe(undefined);
  watch.frozen = false;
  watch.flush = undefined;
  watch.pending = undefined;
});

const read =
  (type: string, batch: (n: number) => Response | Promise<Response>) =>
  (_m: string, path: string) => {
    if (path === '/device/type') return ok({ type, configEpoch: 3, suspended: false });
    if (path === '/batch') return batch(0);
    return ok({});
  };

describe('a queue left by a switch to a non-staff type', () => {
  it.each(['kiosk', 'customer', 'monitor'])(
    'a refused /batch for %s never drops the reads: the switch holds until the server judges them',
    async (target) => {
      believe('scanner');
      const queue = await queueOf(3);
      const h = harness(
        read(target, () => problem(403, 'KIOSK_NOT_ALLOWED')),
        { queue },
      );
      h.unbind();
      await h.sw.check();
      expect(errors).not.toHaveBeenCalled();
      expect((await queue.all()).length).toBe(3);
      expect(h.wipe).not.toHaveBeenCalled();
      expect(h.reload).not.toHaveBeenCalled();
    },
  );

  it('a switched screen reconnects and its queue is answered: the client then wipes and reloads', async () => {
    believe('scanner');
    const queue = await queueOf(3);
    const h = harness(
      read('customer', async () => {
        for (const r of await queue.all()) await queue.remove(r.key);
        return ok({ items: [] });
      }),
      { queue },
    );
    h.unbind();
    await h.sw.check();
    expect(errors).not.toHaveBeenCalled();
    expect(h.wipe).toHaveBeenCalledWith('customer');
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('unsynced staff reads go up under the scanner path before the kiosk takes over', async () => {
    believe('scanner');
    const queue = await queueOf(2);
    const sent: number[] = [];
    const h = harness(
      read('kiosk', async () => {
        const rows = await queue.all();
        sent.push(rows.length);
        for (const r of rows) await queue.remove(r.key);
        return ok({ items: rows.map((r) => ({ idempotencyKey: r.key })) });
      }),
      { queue },
    );
    h.unbind();
    await h.sw.check();
    expect(sent).toEqual([2]);
    expect(errors).not.toHaveBeenCalledWith('scan.switch.reads_dropped', expect.anything());
    expect(await queue.all()).toEqual([]);
    expect(h.wipe).toHaveBeenCalledWith('kiosk');
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('a network error holds the slate, then the answer lets the switch finish', async () => {
    believe('scanner');
    const queue = await queueOf(1);
    let up = false;
    const slate = vi.fn();
    const h = harness(
      read('kiosk', async () => {
        if (!up) throw new TypeError('offline');
        for (const r of await queue.all()) await queue.remove(r.key);
        return ok({ items: [] });
      }),
      { queue, onUnknown: slate },
    );
    h.unbind();
    await h.sw.check();
    expect(h.wipe).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
    expect(slate).toHaveBeenCalledWith(expect.anything());
    up = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(errors).not.toHaveBeenCalled();
    expect(h.wipe).toHaveBeenCalledWith('kiosk');
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('after 24 h offline the reads are dropped and the switch finishes', async () => {
    believe('scanner');
    let at = 1_000_000;
    const queue = await queueOf(2);
    const h = harness(
      read('customer', () => {
        throw new TypeError('offline');
      }),
      { queue, now: () => at },
    );
    h.unbind();
    await h.sw.check();
    expect(h.reload).not.toHaveBeenCalled();
    at += 24 * 3_600_000;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(errors).toHaveBeenCalledWith('scan.switch.reads_dropped', {
      count: 2,
      refused: false,
    });
    expect(h.wipe).toHaveBeenCalledWith('customer');
    expect(h.reload).toHaveBeenCalledTimes(1);
  });
});

describe('kiosk offline queue and epoch key', () => {
  it('awaits the kiosk flush with a bound before reload', async () => {
    believe('kiosk');
    watch.flush = () => new Promise<void>(() => undefined);
    const h = harness(read('scanner', () => ok({})));
    h.unbind();
    await h.sw.check();
    expect(h.waits).toContain(10_000);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('logs the kiosk check-ins a timed-out flush leaves behind', async () => {
    believe('kiosk');
    watch.flush = () => new Promise<void>(() => undefined);
    watch.pending = async () => 4;
    const warns = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => undefined);
    const h = harness(read('scanner', () => ok({})));
    h.unbind();
    await h.sw.check();
    expect(warns).toHaveBeenCalledWith('scan.switch.kiosk_reads_dropped', { count: 4 });
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the reported epoch per scanner', async () => {
    const h = harness(read('scanner', () => ok({})));
    h.unbind();
    await h.sw.observe('scanner', false, 'sc-1');
    expect(h.kept.getItem('passbook.scan.appliedEpoch.sc-1')).toBe('3');
    expect(h.kept.getItem('passbook.scan.appliedEpoch.sc-2')).toBeNull();
  });
});

describe('a kiosk that booted from the type read', () => {
  it('is watched with no session: the switch observes the kiosk by its id', async () => {
    believe('kiosk');
    const h = harness(read('kiosk', () => ok({})));
    const calls = typeCalls(h.api.request);
    await calls.typeSwitch(
      { reload: vi.fn(), capabilities: () => ({}) as never, revoked: vi.fn() },
      null,
      false,
      { id: 'k-1' },
    );
    expect(watch.type).toBe('kiosk');
  });
});
