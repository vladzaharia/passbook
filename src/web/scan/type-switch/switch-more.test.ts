import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from './state.ts';
import { appliedOf, flush, harness, ok } from './switch.test-support.ts';
import { believe, RELOADED_KEY } from './switch.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  believe(undefined);
  watch.frozen = false;
});

const typeRead =
  (type: string, configEpoch = 3) =>
  (_m: string, path: string) =>
    path === '/device/type' ? ok({ type, configEpoch, suspended: false }) : ok({});

describe('switch ordering and reports', () => {
  it('drains before it wipes and keeps the old header while frozen', async () => {
    believe('scanner');
    const order: string[] = [];
    const h = harness(typeRead('kiosk'), {
      drain: async () => void order.push('drain'),
    });
    h.wipe.mockImplementation(async () => void order.push('wipe'));
    h.unbind();
    await h.sw.check();
    expect(order).toEqual(['drain', 'wipe']);
    believe('kiosk');
    expect(watch.type).toBe('scanner');
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('switching back to the original type applies again', async () => {
    believe('scanner');
    let stored = 'kiosk';
    const h = harness((m, p) => typeRead(stored)(m, p));
    h.unbind();
    await h.sw.check();
    watch.frozen = false;
    believe('kiosk');
    stored = 'scanner';
    h.store.removeItem(RELOADED_KEY);
    await h.sw.check();
    expect(h.wipe).toHaveBeenNthCalledWith(1, 'kiosk');
    expect(h.wipe).toHaveBeenNthCalledWith(2, 'scanner');
    expect(h.reload).toHaveBeenCalledTimes(2);
  });

  it('a 409 during a check asks for one more read', async () => {
    believe('scanner');
    const h = harness(typeRead('scanner'));
    h.unbind();
    const first = h.sw.check();
    await h.sw.check();
    await first;
    await flush();
    expect(h.calls.filter((c) => c.path === '/device/type')).toHaveLength(2);
  });

  it('reports applied on boot when the epoch is newer, once', async () => {
    const h = harness(typeRead('customer', 5));
    h.unbind();
    await h.sw.check();
    await h.sw.check();
    const reports = h.calls.filter((c) => c.path === '/device');
    expect(reports).toHaveLength(1);
    expect(appliedOf(reports[0])).toEqual({ type: 'customer', configEpoch: 5, ok: true });
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('a public target holds the switch until the queue has an answer', async () => {
    believe('scanner');
    const slate = vi.fn();
    let left = false;
    const h = harness(typeRead('kiosk'), { onUnknown: slate, flush: async () => left });
    h.unbind();
    await h.sw.check();
    expect(slate).toHaveBeenCalled();
    expect(h.wipe).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
    left = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.wipe).toHaveBeenCalledWith('kiosk');
    expect(h.reload).toHaveBeenCalledTimes(1);
    h.sw.stop();
  });

  it('a staff target does not flush the queue first', async () => {
    believe('kiosk');
    const flush = vi.fn(async () => false);
    const h = harness(typeRead('scanner'), { flush });
    h.unbind();
    await h.sw.check();
    expect(flush).not.toHaveBeenCalled();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('a kiosk waits out a result and cuts an input flow to the desk slate', async () => {
    believe('kiosk');
    const slate = vi.fn();
    watch.busy = () => (slate.mock.calls.some(([s]) => s) ? 'idle' : 'input');
    const h = harness(typeRead('scanner'), { onUnknown: slate });
    h.unbind();
    await h.sw.check();
    expect(slate).toHaveBeenCalledWith(expect.anything());
    expect(h.waits).toContain(3000);
    expect(h.reload).toHaveBeenCalledTimes(1);
    let polls = 0;
    watch.busy = () => (polls++ < 2 ? 'result' : 'idle');
    h.waits.length = 0;
    watch.frozen = false;
    believe('kiosk');
    h.store.removeItem(RELOADED_KEY);
    await h.sw.check();
    expect(h.waits).toEqual([250, 250]);
    watch.busy = undefined;
  });
});
