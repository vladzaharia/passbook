import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReaderState } from '../../../shared/contracts/reader-bridge.ts';
import { connectNativeReader } from '../input/native-reader.ts';
import type { CardSession } from '../input/reader/card-link.ts';
import type { ReaderSlot } from '../input/reader/reader-source.ts';
import { connectPageBridge } from './page-bridge.ts';
import { pageShell, resetPageShell } from './page-shell.ts';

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
const last = (n: Native, op: string) => n.sent.findLastIndex((m) => m.op === op);
const flush = () => new Promise((r) => setTimeout(r, 0));

const state = (id = 'r-0123abcd'): ReaderState => ({
  id,
  model: 'acr1555u',
  transport: 'usb',
  state: 'ready',
  active: false,
  mode: 'app',
  pinned: true,
  pinnedBy: 'device',
  passThrough: true,
});

function reader(
  n: Native,
  opts: {
    readers?: boolean;
    advertise?: () => boolean;
    shell?: object;
    tagEnded?: (e: string) => void;
    settleReady?: () => void;
  } = {},
) {
  const slots: ReaderSlot[] = [];
  const cards: CardSession[] = [];
  const client = connectNativeReader(
    {
      read: () => ({ track: `i-${Math.random()}` }),
      cancelled: () => undefined,
      unsupported: () => undefined,
      tagEnded: opts.tagEnded,
      settleReady: opts.settleReady,
      shell: { setTimeout: () => undefined, ...opts.shell },
      ...(opts.readers
        ? {
            advertiseReaders: opts.advertise,
            readers: {
              role: () => 'scan' as const,
              use: () => true,
              attach: (slot: ReaderSlot) => {
                slots.push(slot);
                slot.onCard((c) => cards.push(c));
                return () => undefined;
              },
            },
          }
        : {}),
    },
    n.bridge,
  );
  return { client, slots, cards };
}

describe('page bridge: external readers across attached readers (R2)', () => {
  it('replays the reader list to a reader attached with no hello, and it can open an exchange', async () => {
    const n = native();
    const scanner = reader(n, { readers: true });
    await flush();
    n.ready();
    n.emit({ event: 'readers', readers: [state()] });
    expect(scanner.slots).toHaveLength(1);
    const hellos = ops(n, 'hello').length;
    const badge = reader(n, { readers: true });
    expect(ops(n, 'hello')).toHaveLength(hellos);
    expect(badge.slots).toHaveLength(1);
    n.emit({ event: 'readerCard', reader: 'r-0123abcd', session: 's-1', atr: '3B8F' });
    expect(ops(n, 'readerCardDone')).toEqual([]);
    expect(badge.cards).toHaveLength(1);
    badge.cards[0]?.exchange([new Uint8Array([0, 0xa4])]).catch(() => undefined);
    expect(ops(n, 'readerApdu')).toHaveLength(1);
  });

  it('delivers later reader-list events to every attached reader', async () => {
    const n = native();
    const scanner = reader(n, { readers: true });
    await flush();
    n.ready();
    const badge = reader(n, { readers: true });
    n.emit({ event: 'readers', readers: [state('r-aaaa1111')] });
    expect(scanner.slots.map((s) => s.id)).toEqual(['r-aaaa1111']);
    expect(badge.slots.map((s) => s.id)).toEqual(['r-aaaa1111']);
  });

  it('a hello clears the cached list: a reader attached after it is not handed a stale one', async () => {
    const n = native();
    const scanner = reader(n, { readers: true });
    await flush();
    n.ready();
    n.emit({ event: 'readers', readers: [state()] });
    scanner.client?.rehello();
    n.ready();
    const badge = reader(n, { readers: true });
    expect(badge.slots).toHaveLength(0);
  });
});

describe('page bridge: the owner resumes after every hello (R1)', () => {
  it('a non-owner detach that changes the union is followed by the owner start', async () => {
    const n = native();
    const a = reader(n, { readers: true });
    const b = reader(n);
    await flush();
    n.ready();
    b.client?.start();
    const hellos = ops(n, 'hello').length;
    a.client?.dispose();
    expect(ops(n, 'hello')).toHaveLength(hellos + 1);
    expect(last(n, 'start')).toBeGreaterThan(last(n, 'hello'));
  });

  it('rehello resumes the owner: start when it wants to read, stop when it does not', async () => {
    const n = native();
    let advertise = true;
    const a = reader(n, { readers: true, advertise: () => advertise });
    await flush();
    n.ready();
    a.client?.start();
    advertise = false;
    a.client?.rehello();
    expect(n.sent.at(-1)).toMatchObject({ op: 'start' });
    expect(last(n, 'start')).toBeGreaterThan(last(n, 'hello'));
    a.client?.stop();
    a.client?.rehello();
    expect(last(n, 'stop')).toBeGreaterThan(last(n, 'hello'));
  });
});

describe('page bridge: reconnect brightness (R3)', () => {
  it('hands the old native its backlight back and registers the shell on the new one', async () => {
    const n = native();
    const m = native();
    reader(n);
    await flush();
    n.ready(['brightness']);
    void pageShell.brightness(0.4);
    expect(ops(n, 'brightness')).toMatchObject([{ level: 0.4 }]);
    connectPageBridge(m.bridge, { setTimeout: () => undefined });
    expect(ops(n, 'brightness').at(-1)).toMatchObject({ level: null });
    m.ready(['brightness']);
    void pageShell.brightness(0.2);
    expect(ops(m, 'brightness')).toMatchObject([{ level: 0.2 }]);
    expect(ops(n, 'brightness')).toHaveLength(2);
  });
});

describe('page bridge: timer and crash reports (F9)', () => {
  it('the newest caller timer is used by an existing bridge', async () => {
    const n = native();
    const first = vi.fn();
    const second = vi.fn();
    connectPageBridge(n.bridge, { setTimeout: first });
    const a = reader(n);
    await flush();
    n.ready(['shell']);
    connectPageBridge(n.bridge, { setTimeout: second });
    void a.client?.shell.openSettings('app');
    expect(second).toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
  });

  it('crash reports reach the owner only', async () => {
    const n = native();
    const a = vi.fn();
    const b = vi.fn();
    reader(n, { shell: { crashReports: a } });
    reader(n, { shell: { crashReports: b } });
    await flush();
    n.ready(['crashReports']);
    n.emit({
      event: 'crashReports',
      reports: [{ id: 'c-1', kind: 'crash', at: 1, appVersion: '1', os: 'ios', detail: 'x' }],
    });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe('page bridge: reentrancy (F10)', () => {
  it('a tagEnded listener that reads a tag during attach is no longer the owner, so no orphan read', async () => {
    const n = native();
    const holder: { a?: ReturnType<typeof reader> } = {};
    const a = reader(n, {
      tagEnded: () => {
        expect(holder.a?.client?.tagRead('Hold')).toBeNull();
      },
    });
    holder.a = a;
    await flush();
    n.ready();
    a.client?.tagRead('Hold');
    const reads = ops(n, 'tagRead').length;
    reader(n);
    expect(ops(n, 'tagRead')).toHaveLength(reads);
  });

  it('a reader detached by another during state dispatch gets no state after its end', async () => {
    const n = native();
    let armed = false;
    const holder: { b?: ReturnType<typeof reader> } = {};
    const bState = vi.fn();
    reader(n, { settleReady: () => armed && holder.b?.client?.dispose() });
    holder.b = reader(n, { settleReady: bState });
    await flush();
    n.ready();
    bState.mockClear();
    armed = true;
    n.ready();
    expect(bState).not.toHaveBeenCalled();
  });
});
