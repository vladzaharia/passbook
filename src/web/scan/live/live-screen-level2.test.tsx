import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { resolvedPreset } from '../marquee/resolved-preset.ts';
import { LiveScreen } from './live-screen.tsx';

const ID = '01900000-0000-7000-8000-0000000000';

class LiveSocket {
  static readonly OPEN = 1;
  static instances: LiveSocket[] = [];
  readyState = LiveSocket.OPEN;
  onmessage: ((event: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    LiveSocket.instances.push(this);
  }
  send() {}
  close() {}
  publish(row: ScanLiveRow) {
    this.onmessage?.({ data: JSON.stringify({ cursor: row.id, rows: [row] }) });
  }
}

const view = (screen: string, extra: Record<string, unknown> = {}) => ({
  v: 1,
  ref: 'r1',
  at: Date.now(),
  where: 'Front door',
  screen,
  band: { headline: 'Checked in', sub: null },
  greet: null,
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
  ...extra,
});

let seq = 10;
function row(kind: ScanLiveRow['kind'], customer?: unknown): ScanLiveRow {
  seq += 1;
  return {
    id: `${ID}${seq}`,
    at: Date.now(),
    scannerId: `${ID}01`,
    scannerName: 'Front door',
    passId: null,
    holder: null,
    photoUrl: null,
    kind,
    direction: kind === 'ok' ? 'in' : null,
    label: kind === 'ok' ? 'Checked in' : 'Check required',
    presented: true,
    ...(customer ? { customer } : {}),
  } as ScanLiveRow;
}

function customerSession(customer?: Record<string, unknown>, timeZone = 'America/Chicago') {
  const base = sessionFixture();
  const scanner = base.scanner;
  return {
    ...base,
    scanner: scanner
      ? {
          ...scanner,
          deviceRole: 'customer' as const,
          timeZone,
          settings: {
            ...scanner.settings,
            ...(customer ? { display: { customer } } : {}),
          },
        }
      : null,
  } as ScanSession;
}

function mount(session: ScanSession) {
  const out = render(<LiveScreen session={session} refetch={vi.fn(async () => {})} />);
  const socket = LiveSocket.instances[0];
  const stage = () => out.container.querySelector('[data-testid="duo-customer-display"]');
  return { ...out, socket, stage };
}

beforeEach(() => {
  LiveSocket.instances = [];
  vi.stubGlobal('WebSocket', LiveSocket);
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({ matches: false, media: query }) as MediaQueryList,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The seat is the one Buddy on the stage; none is drawn in the card itself. */
const outsideSeat = (root: Element | null | undefined) =>
  [...(root?.querySelectorAll('[data-buddy]') ?? [])].filter(
    (e) => !e.closest('[data-testid="mq-seat"]'),
  );

describe('customer live screen, level 2', () => {
  it('asks for level 2 in the hello', () => {
    mount(customerSession());
    expect(LiveSocket.instances[0]?.url).toContain('level=2');
  });

  it('draws a level-1 body as it always did', () => {
    const { socket, stage, container } = mount(customerSession());
    act(() => socket?.publish(row('ok', view('ok'))));
    expect(stage()).toHaveAttribute('data-status', 'accepted');
    expect(container.querySelector('h1')).toHaveTextContent('Checked in');
    expect(container.querySelector('.pg, .until')).toBeNull();
    expect(outsideSeat(container)).toHaveLength(0);
  });

  it('reaches the hold slot from a hold body, with no Buddy', () => {
    const { socket, stage, container } = mount(customerSession());
    act(() =>
      socket?.publish(row('heads_up', view('hold', { band: { headline: 'Dana', sub: 'x' } }))),
    );
    expect(container.querySelector('h1')).toHaveTextContent('Already in');
    expect(container.textContent).not.toMatch(/Dana/);
    expect(stage()).toHaveAttribute('data-status', 'attention');
    expect(outsideSeat(container)).toHaveLength(0);
  });

  it('reaches the partial slot, amber, and keeps the sub line', () => {
    const { socket, container } = mount(customerSession());
    act(() =>
      socket?.publish(
        row(
          'ok',
          view('ok', { partial: true, band: { headline: 'Checked in', sub: 'Balance $0.00' } }),
        ),
      ),
    );
    expect(container.textContent).toContain('Balance $0.00');
    expect(container.querySelector('.vs-v1')).not.toBeNull();
    expect(container.querySelector('[data-tone="warn"]')).not.toBeNull();
    expect(outsideSeat(container)).toHaveLength(0);
  });

  it('reaches the value slot from a figure on an ok body', () => {
    const { socket, container } = mount(customerSession({ preset: 'receipt' }));
    act(() =>
      socket?.publish(
        row(
          'ok',
          view('ok', { figure: '$12.00', band: { headline: 'Paid', sub: 'Balance $30.50' } }),
        ),
      ),
    );
    expect(container.textContent).toContain('$12.00');
    expect(container.textContent).toContain('Paid');
    expect(container.querySelector('.rc')).not.toBeNull();
  });

  it('shows until as text and the stamps as "n of goal"', () => {
    const { socket, container } = mount(customerSession());
    act(() =>
      socket?.publish(
        row('ok', view('ok', { until: 'Good until 1:07 PM', progress: { n: 3, goal: 5 } })),
      ),
    );
    expect(container.querySelector('.until')).toHaveTextContent('Good until 1:07 PM');
    expect(container.querySelector('.pg')).toHaveAttribute('aria-label', '3 of 5');
    expect(container.querySelectorAll('.pg-dots i[data-on]')).toHaveLength(3);
    expect(container.querySelectorAll('.pg-dots i')).toHaveLength(5);
  });

  it.each([
    [true, true],
    [false, false],
  ])('draws the seal with the door mark %s: %s', (mark, shown) => {
    const session = {
      ...customerSession(),
      screenInfo: { media: ['wallet'], passes: [], more: 0, ways: ['camera'], liveCodeMark: mark },
    } as unknown as ScanSession;
    const { socket, container } = mount(session);
    act(() => socket?.publish(row('ok', view('ok', { liveCode: true }))));
    expect(!!container.querySelector('[data-testid="marquee-livecode"]')).toBe(shown);
  });

  it('draws the seal on a ready row with no draft', () => {
    const session = {
      ...customerSession(),
      screenInfo: { media: ['wallet'], passes: [], more: 0, ways: ['camera'], liveCodeMark: true },
    } as unknown as ScanSession;
    const { socket, container } = mount(session);
    act(() => socket?.publish(row('ready', view('ok', { liveCode: true }))));
    expect(container.querySelectorAll('[data-testid="marquee-livecode"]')).toHaveLength(1);
  });

  it('formats a bare instant in the org zone', () => {
    const { socket, container } = mount(customerSession(undefined, 'America/New_York'));
    act(() => socket?.publish(row('ok', view('ok', { until: '2026-12-06T19:07:00Z' }))));
    expect(container.querySelector('.until')?.textContent).toMatch(/^Good until 2:07\sPM$/);
  });

  it('takes the preset and the verdict style from the device settings', () => {
    const { socket, container } = mount(
      customerSession({ preset: 'validator', verdict: { style: 'v5' } }),
    );
    act(() => socket?.publish(row('ok', view('ok'))));
    expect(container.querySelector('.pr-validator.vs-v5')).not.toBeNull();
  });

  it('holds an accepted entry for the device dwell', () => {
    vi.useFakeTimers();
    const { socket, stage } = mount(customerSession({ dwell: { okMs: 2_000, seeDeskMs: 8_000 } }));
    act(() => socket?.publish(row('ok', view('ok'))));
    expect(stage()).toHaveAttribute('data-status', 'accepted');
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    expect(stage()).toHaveAttribute('data-status', 'ready');
  });

  it("keeps the Validator and today's hold with no display settings", () => {
    vi.useFakeTimers();
    const { socket, stage, container } = mount(customerSession());
    act(() => socket?.publish(row('ok', view('ok'))));
    expect(container.querySelector('.pr-validator')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(3_500);
    });
    expect(stage()).toHaveAttribute('data-status', 'accepted');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(stage()).toHaveAttribute('data-status', 'ready');
  });

  it('reports the explicit preset it draws', () => {
    const { socket, container } = mount(customerSession({ preset: 'split' }));
    act(() => socket?.publish(row('ok', view('ok'))));
    expect(resolvedPreset.get()).toBe('split');
    expect(container.querySelector('[data-preset]')).toHaveAttribute('data-preset', 'split');
  });

  it('reports what an auto screen draws', () => {
    const { socket, container } = mount(customerSession({ preset: 'auto' }));
    act(() => socket?.publish(row('ok', view('ok'))));
    const drawn = container.querySelector('[data-preset]')?.getAttribute('data-preset');
    expect(drawn).toBeTruthy();
    expect(resolvedPreset.get()).toBe(drawn);
  });
});
