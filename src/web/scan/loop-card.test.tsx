import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import type { ScanApi } from './api/scan-api.ts';
import { sessionFixture } from './boot/session.test-support.ts';
import { loopCard } from './loop-card.tsx';
import { fixtureInput, fixtureOutcome, fixtureState } from './machine/fixtures.test-support.ts';
import type { ScanOutcome, ScanState } from './machine/types.ts';
import { recentRow } from './machine/verdict.ts';
import { OfferHost } from './result/success-offers.tsx';

const session = sessionFixture();

function card(
  result: ScanOutcome,
  since: number,
  options: {
    test?: boolean;
    pane?: boolean;
    state?: Partial<ScanState>;
    closeAt?: number;
    session?: ScanSession;
    api?: ScanApi;
  } = {},
) {
  const state = fixtureState({
    loop: {
      s: 'verdict',
      input: fixtureInput(),
      card: null,
      outcome: result,
      since,
      closeAt: options.closeAt ?? null,
      settleAt: null,
      openFrom: since,
      next: null,
    },
    card: { phase: 'up', id: result.scanId ?? result.requestId ?? 'x', kind: 'result' },
    ...options.state,
  });
  const staff: ScanSession =
    options.session ??
    (options.test ? { ...session, scanner: { ...session.scanner!, mode: 'test' } } : session);
  const node = loopCard({
    m: { state, dispatch: vi.fn(), now: since } as never,
    session: staff,
    api: options.api ?? ({} as never),
    runtime: {} as never,
    tagCard: null,
    result,
    handheld: true,
    desk: undefined as never,
    approvedBy: undefined as never,
    leave: vi.fn(),
    setPass: vi.fn(),
  });
  return (
    <OfferHost state={state} session={staff} dispatch={vi.fn()}>
      {options.pane ? <aside>{node}</aside> : node}
    </OfferHost>
  );
}

describe('loopCard staff errors', () => {
  it.each([
    ['system', 'network'],
    ['system', 'timeout'],
    ['system', 'server'],
    ['system', 'rate_limited'],
    ['refused', 'forbidden'],
  ] as const)('%s / %s is the error card, announced once', async (kind, reason) => {
    render(<div data-testid="dock">{card(fixtureOutcome(kind, reason), 1)}</div>);
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByTestId('scan-result')).toBeNull();
  });

  it('keeps unconfirmed answers as verdicts', () => {
    render(<div>{card(fixtureOutcome('system', 'saved_offline'), 1)}</div>);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the next result replaces the error card in the same slot', async () => {
    const { rerender } = render(
      <div data-testid="dock">{card(fixtureOutcome('system', 'server'), 1)}</div>,
    );
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    rerender(<div data-testid="dock">{card(fixtureOutcome('refused', 'expired'), 2)}</div>);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('scan-result')).toBeInTheDocument();
    expect(screen.getByTestId('dock').children).toHaveLength(1);
  });
});

vi.mock('../ui/qr-tile.tsx', () => ({
  QrTile: ({ value }: { value: string }) => <span data-testid="qr">{value}</span>,
}));

describe('the staff result receipt offer', () => {
  beforeAll(() => {
    // jsdom has no modal dialogs.
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
  });
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const locator = '0123456789abcdef0123456789abcdef';
  const result = (over: Partial<ScanOutcome> = {}) =>
    fixtureOutcome('ok', null, {
      at: Date.now(),
      action: { id: 'check_in', kind: 'check_in', label: 'Check in' },
      receiptOffer: true,
      receiptLocator: locator,
      ...over,
    });
  const offer = () => screen.queryByRole('button', { name: 'Visit receipt' });

  it('keeps the locator only on the live outcome, never in Recent', () => {
    const outcome = result();
    const row = recentRow(outcome, Date.now());
    expect(row?.outcome).not.toHaveProperty('receiptOffer');
    expect(row?.outcome).not.toHaveProperty('receiptLocator');
    expect(outcome.receiptLocator).toBe(locator);
  });

  it('waits for a tap and never extends the original hold on a rerender', () => {
    const now = Date.now();
    const outcome = result();
    const node = () => card(outcome, now, { test: true, closeAt: now + 4_000 });
    const { rerender } = render(node());
    expect(screen.queryByTestId('qr')).toBeNull();
    act(() => vi.advanceTimersByTime(3_000));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    expect(screen.getByRole('dialog', { name: 'Visit receipt' })).toBeInTheDocument();
    expect(screen.getByTestId('qr').textContent).toBe(
      `${location.origin}/account#receipt=${locator}`,
    );
    rerender(node());
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(offer()).toBeNull();
  });

  it('keeps a live receipt across layout changes and never restores a closed one', () => {
    const now = Date.now();
    const guest = result();
    const view = (pane: boolean) => card(guest, now, { test: true, pane });
    const { rerender } = render(view(false));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    const modal = screen.getByRole('dialog');
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut);
    try {
      rerender(view(true));
      expect(screen.getByRole('dialog')).toBe(modal);
      fireEvent.keyDown(modal, { key: 'r' });
      expect(shortcut).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      rerender(view(false));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(offer()).toBeNull();
      fireEvent.keyDown(document, { key: 'r' });
      expect(shortcut).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', shortcut);
    }
  });

  it('requires a paired, canonical locator and a fresh online arrival', () => {
    const now = Date.now();
    for (const over of [
      { receiptLocator: undefined },
      { receiptLocator: locator.toUpperCase() },
      { receiptLocator: locator.slice(1) },
      { receiptLocator: `${locator}#visit` },
      { receiptOffer: undefined },
      { local: true },
      { replay: true },
    ]) {
      const ui = render(card(result(over), now, { test: true }));
      expect(offer()).toBeNull();
      expect(screen.queryByTestId('qr')).toBeNull();
      ui.unmount();
    }
  });

  it('closes the QR if the same scan is replaced with a different locator', () => {
    const now = Date.now();
    const { rerender } = render(card(result(), now, { test: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    rerender(card(result({ receiptLocator: 'b'.repeat(32) }), now, { test: true }));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(offer()).toBeNull();
  });

  it('drops the old code immediately when the next visitor arrives', () => {
    const now = Date.now();
    const { rerender } = render(card(result(), now, { test: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    rerender(
      card(result({ scanId: 'next', receiptOffer: undefined, receiptLocator: undefined }), now, {
        test: true,
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(offer()).toBeNull();
  });

  it('never revives the offer after a disconnect or an Escape dismissal', () => {
    const now = Date.now();
    const outcome = result();
    const node = (online: boolean) => card(outcome, now, { test: true, state: { online } });
    const { rerender } = render(node(true));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    rerender(node(false));
    rerender(node(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(offer()).toBeNull();
    rerender(card(result({ scanId: 'next' }), now, { test: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(offer()).toBeNull();
  });

  it('opens only authorized staff details and clears the private read when another tap queues', async () => {
    const now = Date.now();
    const outcome = result({
      optionalView: true,
      receiptOffer: undefined,
      receiptLocator: undefined,
    });
    const profileView = vi.fn().mockResolvedValue({
      step: 'display',
      receiptId: 'private',
      expiresAt: now + 15_000,
      use: 'once',
      outputs: [{ output: 'city', value: 'Seattle' }],
    });
    const api = { profileView, profileOutcome: vi.fn() } as unknown as ScanApi;
    const named: ScanSession = {
      ...session,
      scanner: {
        ...session.scanner!,
        mode: 'test',
        settings: { ...session.scanner!.settings, staffSignIn: true },
      },
      staff: { id: 'desk', name: 'Desk', role: 'desk' },
    };
    const node = (state?: Partial<ScanState>) => card(outcome, now, { session: named, api, state });
    const view = render(node());
    expect(profileView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Shared details' }));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText('Seattle')).toBeInTheDocument();
    expect(profileView).toHaveBeenCalledWith(
      outcome.scanId,
      { operation: 'optional' },
      expect.anything(),
    );
    const signal = profileView.mock.calls[0]?.[2] as AbortSignal;
    const waiting = {
      loop: {
        s: 'verdict',
        input: fixtureInput(),
        card: null,
        outcome,
        since: now,
        closeAt: null,
        settleAt: null,
        openFrom: now,
        next: fixtureInput({ id: 'next' }),
      },
    } as const;
    view.rerender(node(waiting));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText('Seattle')).toBeNull();
    view.rerender(node());
    expect(screen.queryByRole('button', { name: 'Shared details' })).toBeNull();
    expect(api.profileOutcome).not.toHaveBeenCalled();
  });

  it('rejects stale, replayed, local and non-Test results', () => {
    const now = Date.now();
    const { rerender } = render(card(result(), now));
    expect(offer()).toBeNull();
    for (const outcome of [
      result({ at: now - 15_000 }),
      result({ replay: true }),
      result({ local: true }),
      result({ kind: 'refused' }),
    ]) {
      rerender(card(outcome, now, { test: true }));
      expect(offer()).toBeNull();
    }
  });
});
