import { afterEach, describe, expect, it } from 'vitest';
import type { ReaderState } from '../../../shared/contracts/reader-bridge.ts';
import { resetPageShell } from '../platform/page-shell.ts';
import { connectNativeReader } from './native-reader.ts';
import { createReaderSource } from './reader/reader-source.ts';
import type { RawRead } from './types.ts';

afterEach(resetPageShell);

const ATR = '3B8F8001804F0CA0000003060300030000000068';
const reader: ReaderState = {
  id: 'r-0123abcd',
  model: 'acr1555u',
  transport: 'usb',
  state: 'ready',
  active: false,
  mode: 'app',
  pinned: true,
  pinnedBy: 'device',
  passThrough: true,
};

function setup(withReaders = true, advertise?: () => boolean) {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const source = createReaderSource({
    clock: { now: () => 1_000_000 },
    role: 'scan',
    settings: () => ({ use: true }),
  });
  const reads: RawRead[] = [];
  source.start((r) => reads.push(r));
  let changed = 0;
  const client = connectNativeReader(
    {
      read: () => ({ track: 'x' }),
      cancelled: () => undefined,
      unsupported: () => undefined,
      shell: { setTimeout: () => undefined },
      ...(advertise ? { advertiseReaders: advertise } : {}),
      ...(withReaders
        ? {
            readers: {
              role: () => 'scan' as const,
              use: () => true,
              attach: source.attach,
              onReaders: () => void changed++,
            },
          }
        : {}),
    },
    bridge,
  );
  const event = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  const ready = (features: string[]) => event({ event: 'ready', features, capabilities: {} });
  const flush = () => new Promise((res) => setTimeout(res, 0));
  return { sent, reads, client, event, ready, flush, changed: () => changed };
}

describe('native reader wiring', () => {
  it('lists nfcReaders in hello only when the page wired readers', () => {
    expect(setup().sent[0]).toMatchObject({
      op: 'hello',
      features: expect.arrayContaining(['nfcReaders']),
    });
    resetPageShell();
    expect(setup(false).sent[0]?.features).not.toContain('nfcReaders');
  });

  it('omits nfcReaders from hello when the device may not use a reader, and lists it after a re-hello', () => {
    let on = false;
    const s = setup(true, () => on);
    expect(s.sent[0]?.features).not.toContain('nfcReaders');
    on = true;
    s.client?.rehello();
    expect(s.sent.findLast((o) => o.op === 'hello')?.features).toContain('nfcReaders');
  });

  it('a reader event reaches a slot and yields a read', async () => {
    const s = setup();
    s.ready(['nfcReaders']);
    s.event({ event: 'readers', readers: [reader] });
    expect(s.changed()).toBe(1);
    expect(s.client?.readers?.externalReady()).toBe(true);
    s.event({ event: 'readerCard', reader: reader.id, session: 's1', atr: ATR });
    await s.flush();
    const op = s.sent.find((o) => o.op === 'readerApdu') as { id: string; apdus: string[] };
    expect(op.apdus[0]?.toUpperCase()).toBe('FFCA000000');
    // Versioned like every other op.
    expect(op).toMatchObject({ version: 2 });
  });

  it('sends no reader op when the app did not list the feature', () => {
    const s = setup();
    s.ready(['scanAck']);
    s.event({ event: 'readers', readers: [reader] });
    s.event({ event: 'readerCard', reader: reader.id, session: 's1', atr: ATR });
    expect(s.sent.some((o) => String(o.op).startsWith('reader'))).toBe(false);
    expect(s.client?.readers?.externalReady()).toBe(false);
  });

  it('a new hello session resets the readers', () => {
    const s = setup();
    s.ready(['nfcReaders']);
    s.event({ event: 'readers', readers: [reader] });
    s.ready(['nfcReaders']);
    expect(s.client?.readers?.readers()).toEqual([]);
  });

  it('stop ends open card sessions', () => {
    const s = setup();
    s.ready(['nfcReaders']);
    s.event({ event: 'readers', readers: [reader] });
    s.event({ event: 'readerCard', reader: reader.id, session: 's1', atr: ATR });
    s.client?.stop();
    expect(s.sent.some((o) => o.op === 'readerCardDone' && o.session === 's1')).toBe(true);
  });
});
