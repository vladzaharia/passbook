import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from '../input/native-reader.ts';
import { createBrightness } from './brightness.ts';
import { connectPageBridge } from './page-bridge.ts';
import { pageShell, resetPageShell } from './page-shell.ts';
import { createScreenDim } from './screen-dim.ts';
import { getThermalState, setThermalState } from './thermal-state.ts';

afterEach(() => {
  resetPageShell();
  document.body.replaceChildren();
});

function native() {
  const sent: Record<string, unknown>[] = [];
  const timers: (() => void)[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const emit = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  const setTimeout = (fn: () => void) => void timers.push(fn);
  const ready = (features = ['brightness', 'scanAck']) => emit({ event: 'ready', features });
  return { sent, timers, bridge, emit, ready, setTimeout };
}
type Native = ReturnType<typeof native>;

function reader(n: Native, featuresChanged = vi.fn()) {
  const read = vi.fn(() => ({ track: `i-${Math.random()}` }));
  const tagEnded = vi.fn();
  const client = connectNativeReader(
    {
      read,
      cancelled: () => undefined,
      unsupported: () => undefined,
      tagEnded,
      shell: { setTimeout: n.setTimeout, featuresChanged },
    },
    n.bridge,
  );
  return { client, read, tagEnded, featuresChanged };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const ops = (n: Native, op: string) => n.sent.filter((m) => m.op === op);

describe('connectPageBridge', () => {
  it('is one shared bridge: a second call and every reader use it', () => {
    const n = native();
    expect(connectPageBridge(undefined)).toBeNull();
    const page = connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    expect(connectPageBridge(n.bridge)).toBe(page);
    const handler = n.bridge.onmessage;
    reader(n);
    reader(n);
    expect(n.bridge.onmessage).toBe(handler);
    expect(page?.attached()).toBe(2);
  });

  it('the last attach owns tags; detaching it cancels its read and its late cancelled spares the other', () => {
    const n = native();
    const a = reader(n);
    n.ready();
    a.client?.start();
    const tagA = a.client?.tagRead('Hold a tag');
    n.emit({ event: 'scan', id: 'n-1', source: 'barcode', value: 'X' });
    const b = reader(n);
    expect(ops(n, 'tagCancel')).toEqual([{ version: 2, op: 'tagCancel', id: tagA }]);
    expect(a.tagEnded).toHaveBeenCalledWith('cancelled');
    expect(a.client?.tagRead('Again')).toBeNull();
    const tagB = b.client?.tagRead('Hold a tag');
    expect(tagB).toBeTruthy();
    const starts = ops(n, 'start').length;
    b.client?.dispose();
    expect(ops(n, 'tagCancel').at(-1)).toMatchObject({ id: tagB });
    expect(ops(n, 'tagSessionEnd')).toEqual([]);
    // A is the owner again and its reading resumes.
    expect(ops(n, 'start').length).toBe(starts + 1);
    n.emit({ event: 'cancelled', id: tagB });
    n.emit({ event: 'timeout', id: tagA });
    expect(a.client?.unanswered()).toHaveLength(1);
    expect(b.read).not.toHaveBeenCalled();
    n.emit({ event: 'scan', id: 'n-2', source: 'barcode', value: 'Y' });
    expect(a.read).toHaveBeenCalledTimes(2);
  });

  it('brightness reaches the shell with no reader attached', async () => {
    const n = native();
    const page = connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    await flush();
    expect(n.sent[0]).toMatchObject({ op: 'hello' });
    n.ready();
    expect(page?.attached()).toBe(0);
    const op = pageShell.brightness(0.5, 0);
    const [sent] = ops(n, 'brightness') as { id: string }[];
    expect(sent).toMatchObject({ level: 0.5 });
    n.emit({ event: 'shellResult', id: sent?.id, ok: true });
    await expect(op).resolves.toEqual({ ok: true });
  });

  it('a ready that drops power clears the held heat and battery reading', () => {
    const n = native();
    connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    n.emit({ event: 'ready', version: 2, features: ['power'] });
    setThermalState('slow');
    expect(getThermalState()).toBe('slow');
    n.emit({ event: 'ready', version: 2, features: ['brightness'] });
    expect(getThermalState()).toBe('nominal');
  });

  it('featuresChanged fans out once per ready to each reader and subscriber', () => {
    const n = native();
    const a = reader(n);
    const b = reader(n);
    const sub = vi.fn();
    const off = pageShell.onFeaturesChanged(sub);
    n.ready();
    expect(a.featuresChanged).toHaveBeenCalledTimes(1);
    expect(b.featuresChanged).toHaveBeenCalledTimes(1);
    expect(sub).toHaveBeenCalledTimes(1);
    off();
  });

  it('pagehide disconnects and hands the held level back once', () => {
    const n = native();
    const page = connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    const a = reader(n);
    n.ready();
    const brightness = createBrightness(pageShell, {
      deviceType: 'customer',
      dim: createScreenDim(document, () => false),
      wakeLock: { requestQuiet: vi.fn(), release: vi.fn() },
    });
    brightness.set({ level: 0.5, rampMs: 0 });
    globalThis.dispatchEvent(new Event('pagehide'));
    expect(n.bridge.onmessage).toBeNull();
    expect(pageShell.has('brightness')).toBe(false);
    brightness.dispose();
    globalThis.dispatchEvent(new Event('pagehide'));
    expect(ops(n, 'brightness').filter((m) => m.level === null)).toHaveLength(1);
    expect(page?.attached()).toBe(0);
    a.client?.dispose();
    expect(connectPageBridge(n.bridge)).not.toBe(page);
  });

  it('leaks no reader, timer or pending op over 100 attach and detach cycles', async () => {
    const n = native();
    const page = connectPageBridge(n.bridge, { setTimeout: n.setTimeout });
    const stay = reader(n);
    n.ready();
    const timers = n.timers.length;
    const gone = vi.fn();
    for (let i = 0; i < 100; i++) {
      const r = reader(n, gone);
      r.client?.tagRead('Hold a tag');
      r.client?.dispose();
    }
    expect(page?.attached()).toBe(1);
    expect(n.timers.length).toBe(timers);
    gone.mockClear();
    n.ready();
    expect(gone).not.toHaveBeenCalled();
    expect(stay.featuresChanged).toHaveBeenCalledTimes(2);
    const op = pageShell.brightness(0.5, 0);
    page?.dispose();
    await expect(op).resolves.toEqual({ ok: false, code: 'TIMEOUT' });
  });
});
