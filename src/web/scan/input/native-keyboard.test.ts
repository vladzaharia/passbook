import { describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from './native-reader.ts';
import type { ReadResult } from './native-settle.ts';
import type { KeyboardTagContext } from './reader/keyboard-tag.ts';

const named: KeyboardTagContext = {
  role: 'scan',
  settings: { use: true, connection: 'keyboard' },
};

function setup(ctx: KeyboardTagContext | null) {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const read = vi.fn((): ReadResult => ({ track: 'input-1' }));
  connectNativeReader(
    {
      read,
      cancelled: vi.fn(),
      unsupported: vi.fn(),
      capabilities: vi.fn(),
      shell: { setTimeout: () => undefined },
      ...(ctx ? { keyboardTag: () => ctx } : {}),
    },
    bridge,
  );
  const scan = (value: string) =>
    bridge.onmessage?.({
      data: JSON.stringify({ version: 1, event: 'scan', id: 'native-1', source: 'barcode', value }),
    });
  return { sent, read, scan };
}

describe('native input field keyboard tags', () => {
  it('a prefixed barcode value is an nfc-tag read', () => {
    const s = setup(named);
    s.scan('`04A2B3C4');
    expect(s.read).toHaveBeenCalledWith({
      method: 'nfc',
      tag: { uid: '04a2b3c4', tech: 'unknown', source: 'keyboard' },
    });
  });

  it('a plain value stays a code', () => {
    const s = setup(named);
    s.scan('4006381333931');
    expect(s.read).toHaveBeenCalledWith({ method: 'wedge', code: '4006381333931' });
  });

  it('without a keyboard reader the prefixed value stays a code', () => {
    const s = setup(null);
    s.scan('`04A2B3C4');
    expect(s.read).toHaveBeenCalledWith({ method: 'wedge', code: '`04A2B3C4' });
  });

  it('is dropped, not read, while a slot is active', () => {
    const s = setup({ ...named, slotActive: true });
    s.scan('`04A2B3C4');
    expect(s.read).not.toHaveBeenCalled();
    expect(s.sent.at(-1)).toMatchObject({ id: 'native-1' });
  });
});
