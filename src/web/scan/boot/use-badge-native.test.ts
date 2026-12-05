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

  const READER = {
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
  const ATR = '3B8F8001804F0CA0000003060300030000000068';
  const tick = () => new Promise((r) => setTimeout(r, 0));
  /** Presents a card and answers each command until a read is routed or the card is done. */
  async function present(
    b: ReturnType<typeof bridge>,
    route: { mock: { calls: unknown[] } },
  ): Promise<number> {
    b.emit({ event: 'readerCard', reader: READER.id, session: 's', atr: ATR });
    let answered = 0;
    for (let i = 0; i < 20 && !route.mock.calls.length; i++) {
      await tick();
      const ops = b.sent.filter((m) => m.op === 'readerApdu') as { id: string; apdus: string[] }[];
      for (; answered < ops.length; answered++) {
        const op = ops[answered] as { id: string; apdus: string[] };
        const resp = op.apdus[0]?.toUpperCase() === 'FFCA000000' ? '04A1B2C3D4E5F69000' : '6A81';
        b.emit({ event: 'readerApdu', id: op.id, session: 's', responses: [resp] });
      }
    }
    return answered;
  }
  const start = (on: boolean) => {
    const b = bridge();
    const claims = createInputClaims({ origins: [], clock, ids: { id: () => 'x' } });
    const route = vi.spyOn(claims, 'route');
    const hook = renderHook(({ on }) => useBadgeNative(claims, on, 'scan'), {
      initialProps: { on },
    });
    b.emit({ event: 'ready', features: ['nfcReaders'] });
    b.emit({ event: 'readers', readers: [READER] });
    return { b, route, ...hook };
  };

  it('feeds a reader card to the claim once active', async () => {
    const { b, route, unmount } = start(true);
    await present(b, route);
    unmount();
    expect(route.mock.calls.length).toBeGreaterThan(0);
  });

  it('drops a reader card while the sheet is inactive, and again after it goes inactive', async () => {
    const { b, route, rerender, unmount } = start(false);
    expect(await present(b, route)).toBe(0);
    rerender({ on: true });
    rerender({ on: false });
    expect(await present(b, route)).toBe(0);
    unmount();
    expect(route).not.toHaveBeenCalled();
  });

  it('drops a reader card after unmount', async () => {
    const { b, route, unmount } = start(true);
    unmount();
    expect(await present(b, route)).toBe(0);
    expect(route).not.toHaveBeenCalled();
  });
});
