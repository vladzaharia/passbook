import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInputClaims } from '../input/claim.ts';
import { useBadgeNative } from './use-badge-native.ts';

const clock = { setTimeout: () => 0, clearTimeout: () => undefined };

function bridge() {
  const sent: Record<string, unknown>[] = [];
  const b = {
    postMessage: (m: string) => sent.push(JSON.parse(m)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  (globalThis as { PassBookNative?: unknown }).PassBookNative = b;
  const emit = (m: object) => b.onmessage?.({ data: JSON.stringify({ version: 2, ...m }) });
  return { sent, emit };
}

afterEach(() => {
  (globalThis as { PassBookNative?: unknown }).PassBookNative = undefined;
});

describe('useBadgeNative readers', () => {
  it('advertises nfcReaders for a staff device and not for a customer screen', () => {
    for (const [role, on] of [
      ['scan', true],
      ['customer', false],
    ] as const) {
      const { sent } = bridge();
      const claims = createInputClaims({ origins: [], clock, ids: { id: () => 'x' } });
      const { unmount } = renderHook(() => useBadgeNative(claims, true, role));
      const hello = sent.find((m) => m.op === 'hello') as { features: string[] };
      expect(hello.features.includes('nfcReaders'), role).toBe(on);
      unmount();
    }
  });

  it('feeds a reader card to the claim once active', async () => {
    const { sent, emit } = bridge();
    const claims = createInputClaims({ origins: [], clock, ids: { id: () => 'x' } });
    const route = vi.spyOn(claims, 'route');
    const { rerender, unmount } = renderHook(({ on }) => useBadgeNative(claims, on, 'scan'), {
      initialProps: { on: false },
    });
    emit({ event: 'ready', features: ['nfcReaders'] });
    emit({
      event: 'readers',
      readers: [
        {
          id: 'r-0123abcd',
          model: 'acr1555u',
          transport: 'usb',
          state: 'ready',
          active: false,
          mode: 'app',
          pinned: true,
          pinnedBy: 'device',
          passThrough: true,
        },
      ],
    });
    rerender({ on: true });
    emit({
      event: 'readerCard',
      reader: 'r-0123abcd',
      session: 's',
      atr: '3B8F8001804F0CA0000003060300030000000068',
    });
    await new Promise((r) => setTimeout(r, 0));
    const id = (sent.find((m) => m.op === 'readerApdu') as { id: string; apdus: string[] }) ?? null;
    expect(id?.apdus[0]).toBe('FFCA000000');
    emit({ event: 'readerApdu', id: id.id, session: 's', responses: ['04A1B2C3D4E5F69000'] });
    for (let i = 0; i < 20 && !route.mock.calls.length; i++) {
      await new Promise((r) => setTimeout(r, 0));
      const next = sent.filter((m) => m.op === 'readerApdu').at(-1) as { id: string };
      if (next && next.id !== id.id)
        emit({ event: 'readerApdu', id: next.id, session: 's', responses: ['6A81'] });
    }
    unmount();
    expect(route.mock.calls.length).toBeGreaterThan(0);
  });
});
