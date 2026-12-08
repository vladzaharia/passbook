import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from '../input/native-reader.ts';
import { connectPageBridge } from './page-bridge.ts';
import { resetPageShell } from './page-shell.ts';

afterEach(resetPageShell);

function native() {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const emit = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  const ready = (features: string[] = ['scanAck', 'nfcReaders']) =>
    emit({ event: 'ready', features });
  return { sent, bridge, emit, ready };
}
type Native = ReturnType<typeof native>;
const ops = (n: Native, op: string) => n.sent.filter((m) => m.op === op);
const idx = (n: Native, pred: (m: Record<string, unknown>) => boolean) =>
  n.sent.findLastIndex(pred);

/** `withReaders` lists `nfcReaders` in this reader's hello; the readers deps are inert. */
function reader(n: Native, withReaders = false) {
  const tagEnded = vi.fn();
  const read = vi.fn(() => ({ track: `i-${Math.random()}` }));
  const cancelled = vi.fn();
  const client = connectNativeReader(
    {
      read,
      cancelled,
      unsupported: () => undefined,
      tagEnded,
      shell: { setTimeout: () => undefined },
      ...(withReaders
        ? {
            readers: {
              role: () => 'scan' as const,
              use: () => true,
              attach: () => () => undefined,
            },
          }
        : {}),
    },
    n.bridge,
  );
  return { client, tagEnded, read, cancelled };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('page bridge handover', () => {
  it('detach sends the hello before the restored owner resumes', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.ready();
    a.client?.start();
    const b = reader(n, true);
    n.ready();
    const hellos = ops(n, 'hello').length;
    b.client?.dispose();
    // B's feature left the union, so one hello goes out, and A's start follows it.
    expect(ops(n, 'hello')).toHaveLength(hellos + 1);
    const hello = idx(n, (m) => m.op === 'hello');
    const start = idx(n, (m) => m.op === 'start');
    expect(start).toBeGreaterThan(hello);
    expect(n.sent.at(-1)).toMatchObject({ op: 'start' });
  });

  it('sends no hello when the hello features do not change', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.ready();
    a.client?.start();
    const hellos = ops(n, 'hello').length;
    const b = reader(n);
    b.client?.dispose();
    expect(ops(n, 'hello')).toHaveLength(hellos);
    expect(n.sent.at(-1)).toMatchObject({ op: 'start' });
  });

  it('a reader attached without a hello still gets the app state', async () => {
    const n = native();
    reader(n);
    await flush();
    n.ready(['scanAck']);
    const b = reader(n);
    b.client?.setTagReading(true);
    n.emit({ event: 'scan', id: 'n-1', source: 'barcode', value: 'X' });
    expect(b.read).toHaveBeenCalledTimes(1);
    expect(ops(n, 'scanAck')).toHaveLength(1);
  });

  it('detaching a non-owner resumes nothing; detaching twice is a no-op', async () => {
    const n = native();
    const page = connectPageBridge(n.bridge, { setTimeout: () => undefined });
    const a = reader(n);
    const b = reader(n);
    await flush();
    n.ready();
    a.client?.start();
    b.client?.start();
    const before = n.sent.length;
    a.client?.dispose();
    expect(n.sent.slice(before)).toEqual([]);
    expect(page?.attached()).toBe(1);
    a.client?.dispose();
    expect(n.sent.slice(before)).toEqual([]);
    b.client?.dispose();
    b.client?.dispose();
    expect(page?.attached()).toBe(0);
    expect(ops(n, 'stop').length).toBeGreaterThan(0);
  });

  it('fires tagEnded only when a tag read was open', () => {
    const n = native();
    const a = reader(n);
    n.ready();
    const b = reader(n);
    expect(a.tagEnded).not.toHaveBeenCalled();
    b.client?.dispose();
    expect(a.tagEnded).not.toHaveBeenCalled();
    a.client?.tagRead('Hold');
    reader(n);
    expect(a.tagEnded).toHaveBeenCalledTimes(1);
    expect(a.tagEnded).toHaveBeenCalledWith('cancelled');
  });

  it('closes a tagRead one-shot with tagCancel{id}, never tagSessionEnd, on attach and on detach', () => {
    const n = native();
    const a = reader(n);
    n.ready();
    const tagA = a.client?.tagRead('Hold');
    const b = reader(n);
    expect(ops(n, 'tagCancel')).toEqual([{ version: 2, op: 'tagCancel', id: tagA }]);
    const tagB = b.client?.tagRead('Hold');
    b.client?.dispose();
    expect(ops(n, 'tagCancel').at(-1)).toEqual({ version: 2, op: 'tagCancel', id: tagB });
    expect(ops(n, 'tagSessionEnd')).toEqual([]);
  });

  it('routes a timeout with no tag id to the reader that started the read, not the owner', () => {
    const n = native();
    const a = reader(n);
    n.ready();
    n.emit({ event: 'scan', id: 'native-7', source: 'barcode', value: 'X' });
    expect(a.client?.unanswered()).toHaveLength(1);
    const b = reader(n);
    b.client?.tagRead('Hold');
    n.emit({ event: 'timeout', id: 'native-7' });
    expect(a.cancelled).toHaveBeenCalledTimes(1);
    expect(b.tagEnded).not.toHaveBeenCalled();
    expect(b.cancelled).not.toHaveBeenCalled();
  });

  it('reconnects after a bfcache pagehide and pageshow: readers stay attached and the owner resumes', async () => {
    const n = native();
    const page = connectPageBridge(n.bridge, { setTimeout: () => undefined });
    const a = reader(n);
    await flush();
    n.ready();
    a.client?.start();
    globalThis.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(n.bridge.onmessage).toBeNull();
    expect(page?.attached()).toBe(1);
    expect(connectPageBridge(n.bridge)).toBe(page);
    const hellos = ops(n, 'hello').length;
    globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(n.bridge.onmessage).not.toBeNull();
    expect(ops(n, 'hello')).toHaveLength(hellos + 1);
    expect(n.sent.at(-1)).toMatchObject({ op: 'start' });
    n.ready(['scanAck']);
    n.emit({ event: 'scan', id: 'n-9', source: 'barcode', value: 'X' });
    expect(a.read).toHaveBeenCalledTimes(1);
    expect(ops(n, 'scanAck')).toHaveLength(1);
    a.client?.dispose();
    expect(page?.attached()).toBe(0);
  });

  it('a pagehide that is not persisted disconnects for good and pageshow does not revive it', async () => {
    const n = native();
    const page = connectPageBridge(n.bridge, { setTimeout: () => undefined });
    reader(n);
    await flush();
    globalThis.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
    globalThis.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(n.bridge.onmessage).toBeNull();
    expect(page?.attached()).toBe(0);
  });

  it('a second connect with another native object rebinds the attached readers, not strands them', async () => {
    const n = native();
    const m = native();
    const a = reader(n);
    await flush();
    n.ready();
    a.client?.start();
    const page = connectPageBridge(m.bridge, { setTimeout: () => undefined });
    expect(page?.attached()).toBe(1);
    expect(n.bridge.onmessage).toBeNull();
    expect(ops(m, 'hello')).toHaveLength(1);
    expect(m.sent.at(-1)).toMatchObject({ op: 'start' });
    m.ready(['scanAck']);
    m.emit({ event: 'scan', id: 'n-1', source: 'barcode', value: 'X' });
    expect(a.read).toHaveBeenCalledTimes(1);
  });
});
