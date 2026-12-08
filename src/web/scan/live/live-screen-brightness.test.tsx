import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { registerPageShell, resetPageShell } from '../platform/page-shell.ts';
import { STAFF_HOLD_MS } from '../staff-sheet/idle.ts';
import { LiveScreen } from './live-screen.tsx';

vi.mock('../boot/use-badge-input.ts', async (orig) => ({
  ...(await orig<typeof import('../boot/use-badge-input.ts')>()),
  useSignInClaims: () => null,
  useBadgeInput: () => ({ nfc: false }),
}));

class QuietSocket {
  static readonly OPEN = 1;
  readyState = QuietSocket.OPEN;
  onmessage = null;
  onopen = null;
  onclose = null;
  send() {}
  close() {}
}

/** 01:00 in Tokyo; 08:00 in Los Angeles and 16:00 UTC, both outside the window. */
const TOKYO_NIGHT = Date.parse('2026-12-08T16:00:00Z');
/** 02:00 in Los Angeles, the default zone; 10:00 UTC and 19:00 in Tokyo, both outside the window. */
const LA_NIGHT = Date.parse('2026-12-08T10:00:00Z');
const SLEEP = [{ days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }];

function session(timeZone: string | undefined, brightness: Record<string, unknown>) {
  const base = sessionFixture();
  const scanner = base.scanner;
  return {
    ...base,
    scanner: scanner
      ? {
          ...scanner,
          deviceRole: 'customer' as const,
          timeZone: timeZone as string,
          settings: { ...scanner.settings, display: { customer: { brightness } } },
        }
      : null,
  } as ScanSession;
}

function shell() {
  const sent: Array<[number | null, number]> = [];
  registerPageShell(
    {
      has: (f) => f === 'brightness',
      brightness: (level, rampMs = 0) => {
        sent.push([level, rampMs]);
        return Promise.resolve({ ok: true });
      },
    },
    () => undefined,
  );
  return sent;
}

beforeEach(() => {
  vi.useFakeTimers({ now: TOKYO_NIGHT });
  vi.stubGlobal('WebSocket', QuietSocket);
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({ matches: query.includes('coarse'), media: query }) as MediaQueryList,
  );
});

afterEach(() => {
  cleanup();
  resetPageShell();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('customer live screen, brightness', () => {
  it('reads sleep hours on the scanner zone', () => {
    shell();
    render(
      <LiveScreen
        session={session('Asia/Tokyo', { idleAfterMin: 1, sleep: SLEEP })}
        refetch={vi.fn(async () => {})}
      />,
    );
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByTestId('mq-sleep')).toBeTruthy();
  });

  it('falls back to the default zone, not UTC, when the scanner has none', () => {
    shell();
    vi.setSystemTime(LA_NIGHT);
    render(
      <LiveScreen
        session={session(undefined, { idleAfterMin: 1, sleep: SLEEP })}
        refetch={vi.fn(async () => {})}
      />,
    );
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByTestId('mq-sleep')).toBeTruthy();
  });

  it('holds the ready level while the staff sheet is open', async () => {
    const sent = shell();
    const { createScanApi } = await import('../api/scan-api.ts');
    render(
      <LiveScreen
        session={session('Asia/Tokyo', { idleAfterMin: 1 })}
        refetch={vi.fn(async () => {})}
        api={createScanApi({ csrf: () => undefined })}
      />,
    );
    act(() => void vi.advanceTimersByTime(60_000));
    expect(sent[sent.length - 1]).toEqual([0.35, 1200]);
    fireEvent.pointerDown(screen.getByTestId('ssheet-hotspot'));
    act(() => void vi.advanceTimersByTime(STAFF_HOLD_MS + 1));
    expect(sent[sent.length - 1]).toEqual([0.8, 0]);
  });
});
