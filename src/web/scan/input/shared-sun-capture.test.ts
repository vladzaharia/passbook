import { afterEach, expect, it, vi } from 'vitest';
import vectors from '../../../../test/vectors/shared-sun-capture.json';
import {
  SharedCaptureCommandSchema,
  SharedCaptureEventSchema,
} from '../../../shared/contracts/shared-sun-capture.ts';
import { resetPageShell } from '../platform/page-shell.ts';
import { connectNativeReader } from './native-reader.ts';

const command = SharedCaptureCommandSchema.parse(vectors.valid[0]);
const reply = SharedCaptureEventSchema.parse(vectors.valid[2]);
if (command.op !== 'sharedSunCapture' || reply.event !== 'sharedSunCapture')
  throw new Error('Missing capture vectors.');
const intent = { ...command.intent, expiresAt: Date.now() + 15_000 };
const sealed = reply.sealed;
function setup(enabled = true) {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const read = vi.fn();
  const reader = connectNativeReader(
    {
      read,
      cancelled: vi.fn(),
      unsupported: vi.fn(),
      managedShared: () => enabled,
      shell: { setTimeout: () => undefined },
    },
    bridge,
  );
  if (!reader?.shared) throw new Error('No test capture port.');
  const shared = reader.shared;
  const emit = (msg: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...msg }) });
  const ready = (features = ['sharedSunCapture']) => emit({ event: 'ready', features });
  const controller = new AbortController();
  const capture = () => shared.capture(intent, controller.signal);
  const id = () => sent.find((s) => s.op === 'sharedSunCapture')?.id;
  return { reader, read, sent, shared, emit, ready, controller, capture, id };
}
afterEach(() => {
  resetPageShell();
  vi.useRealTimers();
});

it('does not arm from hello, a disabled actor, a v1 shell or an expired intent', async () => {
  const f = setup();
  expect(f.sent[0]?.features).toContain('sharedSunCapture');
  await expect(f.capture()).rejects.toThrow();
  f.emit({ version: 1, event: 'ready', features: ['sharedSunCapture'] });
  await expect(f.capture()).rejects.toThrow();
  f.ready();
  expect(f.shared.available()).toBe(true);
  await expect(
    f.shared.capture({ ...intent, expiresAt: Date.now() }, f.controller.signal),
  ).rejects.toThrow();
  expect(f.id()).toBeUndefined();
  f.reader.dispose();
  const disabled = setup(false);
  disabled.ready();
  await expect(disabled.capture()).rejects.toThrow();
  expect(disabled.id()).toBeUndefined();
});

it('takes one sealed response only from the matching request and never a raw tag', async () => {
  const f = setup();
  f.ready();
  const capture = f.capture();
  const id = f.id();
  expect(f.sent.at(-2)?.op).toBe('stop');
  expect(f.sent.at(-1)).toEqual({ version: 2, op: 'sharedSunCapture', id, intent });
  await expect(f.capture()).rejects.toThrow();
  expect(f.reader.tagRead('Tag')).toBeNull();
  f.emit({ ...reply, id: command.id });
  expect(f.shared.pending()).toBe(true);
  f.emit({ ...reply, id });
  await expect(capture).resolves.toEqual(sealed);
  f.emit({ ...reply, id });
  expect(f.read).not.toHaveBeenCalled();
});

it.each(['abort', 'raw', 'malformed', 'timeout', 'removed'] as const)(
  'closes a private encounter after %s, ignoring late raw input until cancellation is acknowledged',
  async (cause) => {
    vi.useFakeTimers();
    const f = setup();
    f.ready();
    const capture = f.capture();
    const id = f.id();
    const raw = {
      event: 'scan',
      id: 'ordinary',
      source: 'nfc-tag',
      tag: { tech: 'a', uid: '04aabbccddeeff' },
    };
    if (cause === 'abort') f.controller.abort();
    if (cause === 'raw') f.emit(raw);
    if (cause === 'malformed') f.emit({ ...reply, id, uid: '04aabbccddeeff' });
    if (cause === 'timeout') vi.advanceTimersByTime(15_000);
    if (cause === 'removed') f.emit({ event: 'capabilities', features: [] });
    await expect(capture).rejects.toThrow();
    expect(f.sent.filter((s) => s.op === 'sharedSunCancel')).toEqual([
      { version: 2, op: 'sharedSunCancel', id },
    ]);
    f.emit({ ...reply, id: command.id });
    f.emit({ ...reply, id, uid: '04aabbccddeeff' });
    f.emit(raw);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.shared.available()).toBe(false);
    f.emit({ event: 'sharedSunCancelled', id });
    expect(f.shared.available()).toBe(cause !== 'removed');
  },
);

it('discards a matching sealed terminal racing cancellation and releases the private reader once', async () => {
  const f = setup();
  f.ready();
  const capture = f.capture();
  const id = f.id();
  f.controller.abort();
  await expect(capture).rejects.toThrow();
  expect(f.shared.pending()).toBe(true);
  f.emit({ ...reply, id });
  expect(f.shared.pending()).toBe(false);
  expect(f.shared.available()).toBe(true);
  const after = f.sent.length;
  f.emit({ ...reply, id });
  expect(f.sent).toHaveLength(after);
  expect(f.read).not.toHaveBeenCalled();
});
