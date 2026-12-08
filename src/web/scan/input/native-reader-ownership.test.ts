import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetPageShell } from '../platform/page-shell.ts';
import { connectNativeReader } from './native-reader.ts';
import { setNfcOn } from './nfc-preference.ts';

afterEach(() => {
  resetPageShell();
  setNfcOn(true);
});

function native() {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const emit = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  return { sent, bridge, emit };
}
type Native = ReturnType<typeof native>;
const flush = () => new Promise((r) => setTimeout(r, 0));

function reader(n: Native, track = 'input-1') {
  const cancelled = vi.fn();
  const client = connectNativeReader(
    {
      read: () => ({ track }),
      cancelled,
      unsupported: () => undefined,
      shell: { setTimeout: () => undefined },
    },
    n.bridge,
  );
  return { client, cancelled };
}

describe('native reader ownership and ids', () => {
  it('a tag timeout does not cancel pending barcode reads', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.emit({ event: 'ready', features: ['scanAck'] });
    n.emit({ event: 'scan', id: 'n-1', source: 'wedge', value: 'abc' });
    const id = a.client?.tagRead('Hold');
    expect(id).toMatch(/^tag-/);
    n.emit({ event: 'timeout', id });
    expect(a.cancelled).not.toHaveBeenCalled();
  });

  it('an nfcOff change while not the owner shows in the restored start', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.emit({ event: 'ready', features: ['scanAck'] });
    a.client?.setTagReading(true);
    a.client?.start();
    expect(n.sent.at(-1)).toMatchObject({ op: 'start' });
    const b = reader(n);
    setNfcOn(false);
    b.client?.dispose();
    expect(n.sent.at(-1)).toMatchObject({ op: 'stop' });
    setNfcOn(true);
    const c = reader(n);
    c.client?.dispose();
    expect(n.sent.at(-1)).toMatchObject({ op: 'start' });
  });

  it('a reader that is not the owner sends no scan-input ops', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.emit({ event: 'ready', features: ['scanAck'] });
    reader(n);
    const before = n.sent.length;
    a.client?.start();
    a.client?.stop();
    a.client?.readNfc();
    expect(a.client?.tagRead('x')).toBeNull();
    expect(
      n.sent
        .slice(before)
        .filter((m) => ['start', 'stop', 'nfcRead', 'tagRead'].includes(String(m.op))),
    ).toEqual([]);
  });

  it('an old native id does not settle a new scan after a rehello', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.emit({ event: 'ready', features: ['scanAck', 'scanSettle'] });
    n.emit({ event: 'scan', id: 'native-1', source: 'wedge', value: 'abc' });
    a.client?.rehello();
    n.emit({ event: 'ready', features: ['scanAck', 'scanSettle'] });
    const before = n.sent.length;
    a.client?.result('input-1', 'accepted');
    expect(n.sent.slice(before).filter((m) => m.op === 'result')).toEqual([]);
  });
});
