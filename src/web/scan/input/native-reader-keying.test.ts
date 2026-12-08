import { afterEach, describe, expect, it } from 'vitest';
import { TAG_HOLD_FEATURE } from '../../../shared/contracts/nfc-tag-writes.ts';
import { TAG_PROGRAM_FEATURE } from '../../../shared/contracts/tag-program-bridge.ts';
import { KEY_PAGE_FEATURES } from '../platform/native-key-bridge.ts';
import { resetPageShell } from '../platform/page-shell.ts';
import { TAG_BLANK_LIFT_FEATURE } from '../tag-job/caps.ts';
import { connectNativeReader } from './native-reader.ts';

afterEach(() => resetPageShell());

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

function reader(n: Native, keying: boolean | { usbReader(): string | null } = true) {
  return connectNativeReader(
    {
      read: () => ({ track: 'input-1' }),
      cancelled: () => undefined,
      unsupported: () => undefined,
      shell: { setTimeout: () => undefined },
      ...(keying
        ? { keying: { transportReady: () => true, ...(keying === true ? {} : keying) } }
        : {}),
    },
    n.bridge,
  );
}

async function openSheet(n: Native) {
  const a = reader(n);
  await flush();
  n.emit({
    event: 'ready',
    features: [TAG_BLANK_LIFT_FEATURE, TAG_PROGRAM_FEATURE, TAG_HOLD_FEATURE],
  });
  const bridge = a?.keyBridge('builtin');
  expect(bridge).not.toBeNull();
  const ac = new AbortController();
  const opened = bridge?.open({ signal: ac.signal, prompt: 'x' } as never);
  await flush();
  expect(n.sent.at(-1)).toMatchObject({ op: 'tagSession', id: 'key-1' });
  return { a, opened };
}

const ends = (n: Native) => n.sent.filter((m) => m.op === 'tagSessionEnd');
const cancels = (n: Native) => n.sent.filter((m) => m.op === 'tagCancel');

describe('native reader keying', () => {
  it('lists the key page features in hello', async () => {
    const n = native();
    reader(n);
    await flush();
    expect(n.sent[0]).toMatchObject({ op: 'hello' });
    expect(n.sent[0]?.features).toEqual(expect.arrayContaining([...KEY_PAGE_FEATURES]));
  });

  it('a newer reader taking the bridge ends a key tap wait by its op id, not tagCancel', async () => {
    const n = native();
    const { opened } = await openSheet(n);
    reader(n, false);
    await flush();
    expect(ends(n)).toMatchObject([{ op: 'tagSessionEnd', session: 'key-1' }]);
    expect(cancels(n)).toEqual([]);
    await opened;
  });

  it('a key tap wait across a new hello is ended, never tagCancel', async () => {
    const n = native();
    const { a, opened } = await openSheet(n);
    a?.rehello();
    // Sent synchronously, so it precedes the owner's resumed start/stop.
    const end = n.sent.findIndex((m) => m.op === 'tagSessionEnd');
    const resume = n.sent.findLastIndex((m) => m.op === 'start' || m.op === 'stop');
    expect(end).toBeGreaterThan(-1);
    expect(end).toBeLessThan(resume);
    await flush();
    expect(ends(n)).toMatchObject([{ op: 'tagSessionEnd', session: 'key-1' }]);
    expect(cancels(n)).toEqual([]);
    await opened;
  });

  it('a held session ends synchronously on hello, before the owner resumed start', async () => {
    const n = native();
    const a = reader(n);
    await flush();
    n.emit({
      event: 'ready',
      features: [TAG_BLANK_LIFT_FEATURE, TAG_PROGRAM_FEATURE, TAG_HOLD_FEATURE],
    });
    const bridge = a?.keyBridge('builtin');
    const opened = bridge?.open({ signal: new AbortController().signal } as never);
    await flush();
    n.emit({
      id: 'key-1',
      event: 'tagSession',
      session: 'minted',
      tag: { tech: 'isodep', uid: '04aa' },
    });
    await opened;
    const held = bridge?.hold('minted', 'h', 1);
    await flush();
    a?.rehello();
    const end = n.sent.findIndex((m) => m.op === 'tagSessionEnd' && m.session === 'minted');
    const resume = n.sent.findLastIndex((m) => m.op === 'start' || m.op === 'stop');
    expect(end).toBeGreaterThan(-1);
    expect(end).toBeLessThan(resume);
    await held;
    await flush();
    expect(n.sent.filter((m) => m.op === 'tagSessionEnd' && m.session === 'minted')).toHaveLength(
      1,
    );
  });

  it('a handover ends a built-in key sheet but leaves a USB keying job running', async () => {
    const n = native();
    const a = reader(n, { usbReader: () => 'r-00000001' });
    await flush();
    n.emit({
      event: 'ready',
      features: [
        TAG_BLANK_LIFT_FEATURE,
        TAG_PROGRAM_FEATURE,
        TAG_HOLD_FEATURE,
        'nfcReaders',
        'readerHold',
      ],
    });
    const usb = a?.keyBridge('usb');
    expect(usb).not.toBeNull();
    const usbOpen = usb?.open({ signal: new AbortController().signal } as never);
    let usbDone = false;
    void usbOpen?.then(() => {
      usbDone = true;
    });
    const sheet = a?.keyBridge('builtin')?.open({ signal: new AbortController().signal } as never);
    await flush();
    reader(n, false);
    await flush();
    expect(ends(n)).toMatchObject([{ op: 'tagSessionEnd', session: 'key-1' }]);
    await sheet;
    expect(usbDone).toBe(false);
    n.emit({ event: 'readerCard', reader: 'r-00000001', session: 'c1', atr: '3B8F' });
    await flush();
    const apdu = n.sent.findLast((m) => m.op === 'readerApdu');
    expect(apdu).toMatchObject({ session: 'c1' });
  });
});
