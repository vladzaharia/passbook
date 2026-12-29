import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { connectNativeReader } from '../../input/native-reader.ts';
import { resetNfcPreference, setNfcOn } from '../../input/nfc-preference.ts';
import type { RawRead } from '../../input/types.ts';
import { managerReaderAvailable, useManagerReader } from './use-manager-reader.ts';

const native = vi.hoisted(() => ({
  options: null as null | Parameters<typeof connectNativeReader>[0],
  ready: false,
  tagRead: vi.fn().mockReturnValue('tag'),
  dispose: vi.fn(),
  external: null as null | ((raw: RawRead) => void),
}));
vi.mock('../../input/native-reader.ts', () => ({
  connectNativeReader: (options: Parameters<typeof connectNativeReader>[0]) => {
    native.options = options;
    return {
      tagRead: native.tagRead,
      tagCancel: vi.fn(),
      stop: vi.fn(),
      dispose: native.dispose,
      readers: { externalReady: () => native.ready },
    };
  },
}));
vi.mock('../../input/reader/reader-source.ts', () => ({
  createReaderSource: () => ({
    attach: vi.fn(),
    start: (emit: (raw: RawRead) => void) => {
      native.external = emit;
      return vi.fn();
    },
  }),
}));
vi.mock('../../platform/native-capabilities.ts', () => ({
  setNativeCapabilities: async () => ({ nfc: { available: true, formats: ['tag-uid'] } }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  native.ready = false;
  native.options = null;
  native.external = null;
  setNfcOn(true);
  resetNfcPreference();
});
const card = {
  uid: '04aabbccddee01',
  tech: 'a',
  source: 'native',
  ndef: { type: 'U', value: 'https://example.test/card' },
} as const;
it('does not offer the protected flow with the device reader turned off or missing', () => {
  expect(managerReaderAvailable()).toBe(false);
  vi.stubGlobal('PassBookNative', {});
  expect(managerReaderAvailable()).toBe(true);
  setNfcOn(false);
  expect(managerReaderAvailable()).toBe(false);
});
it('accepts one complete native card only after explicit arming and drops inputs on teardown', async () => {
  vi.stubGlobal('PassBookNative', {});
  const dispatch = vi.fn();
  const view = renderHook(() => useManagerReader(true, 1, dispatch));
  await act(async () => native.options?.capabilities?.({}));
  expect(view.result.current.available).toBe(true);
  const feed = native.options?.read;
  feed?.({ method: 'nfc', tag: card });
  expect(dispatch).not.toHaveBeenCalled();
  view.result.current.start();
  expect(native.tagRead).toHaveBeenCalledOnce();
  feed?.({ method: 'camera', code: 'guest' });
  feed?.({ method: 'nfc', tag: { ...card, ndef: undefined, incomplete: true } });
  feed?.({ method: 'nfc', tag: { ...card, ndef: undefined, source: 'keyboard' } });
  feed?.({
    method: 'nfc',
    tag: {
      ...card,
      ndef: undefined,
      tech: 'isodep',
      type: 'type4',
      chip: 'NTAG 424 DNA',
      record: { state: 'absent', location: 'e105' },
    },
  });
  feed?.({ method: 'nfc', tag: { ...card, uidRandom: true } });
  expect(dispatch).not.toHaveBeenCalled();
  feed?.({ method: 'nfc', tag: card });
  feed?.({ method: 'nfc', tag: card });
  view.unmount();
  feed?.({ method: 'nfc', tag: card });
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'managerTap', epoch: 1, tag: card });
  expect(native.dispose).toHaveBeenCalledOnce();
});
it('forwards a complete UID-only Basic presentation once for server-side review', () => {
  vi.stubGlobal('PassBookNative', {});
  const dispatch = vi.fn();
  const view = renderHook(() => useManagerReader(true, 3, dispatch));
  const basic = { uid: card.uid, tech: card.tech, source: card.source };
  act(() => view.result.current.start());
  native.options?.read?.({ method: 'nfc', tag: basic });
  native.options?.read?.({ method: 'nfc', tag: basic });
  view.unmount();
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'managerTap', epoch: 3, tag: basic });
});
it('accepts a ready external reader only under kiosk settings and does not start the built-in reader', () => {
  vi.stubGlobal('PassBookNative', {});
  const dispatch = vi.fn();
  const view = renderHook(() => useManagerReader(true, 2, dispatch));
  expect(native.options?.readers?.role()).toBe('kiosk');
  native.ready = true;
  act(() => native.options?.readers?.onReaders?.([]));
  expect(view.result.current.available).toBe(true);
  view.result.current.start();
  native.external?.({ method: 'nfc', tag: { ...card, source: 'reader' } });
  expect(dispatch).toHaveBeenCalledOnce();
  expect(native.tagRead).not.toHaveBeenCalled();
  view.unmount();
});
