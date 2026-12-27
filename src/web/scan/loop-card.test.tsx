import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { loopCard } from './loop-card.tsx';
import { fixtureInput, fixtureOutcome, fixtureState } from './machine/fixtures.test-support.ts';
import type { ScanOutcome, ScanState } from './machine/types.ts';

const session = { scanner: { name: 'Front door' } } as unknown as ScanSession;

function card(
  result: ScanOutcome,
  since: number,
  options: { test?: boolean; state?: Partial<ScanState>; closeAt?: number } = {},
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
  return loopCard({
    m: { state, dispatch: vi.fn(), now: since } as never,
    session: options.test
      ? { ...session, scanner: { ...session.scanner!, mode: 'test' } }
      : session,
    api: {} as never,
    runtime: {} as never,
    tagCard: null,
    result,
    handheld: true,
    desk: undefined as never,
    approvedBy: undefined as never,
    leave: vi.fn(),
    setPass: vi.fn(),
  });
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

  const result = (over: Partial<ScanOutcome> = {}) =>
    fixtureOutcome('ok', null, {
      at: Date.now(),
      action: { id: 'check_in', kind: 'check_in', label: 'Check in' },
      receiptOffer: true,
      ...over,
    });
  const offer = () => screen.queryByRole('button', { name: 'Visit receipt' });

  it('waits for a tap and never extends the original hold on a rerender', () => {
    const now = Date.now();
    const outcome = result();
    const node = () => card(outcome, now, { test: true, closeAt: now + 4_000 });
    const { rerender } = render(node());
    expect(screen.queryByTestId('qr')).toBeNull();
    act(() => vi.advanceTimersByTime(3_000));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    expect(screen.getByRole('dialog', { name: 'Visit receipt' })).toBeInTheDocument();
    expect(screen.getByTestId('qr').textContent).toBe(`${location.origin}/account`);
    rerender(node());
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(offer()).toBeNull();
  });

  it('drops the old code immediately when the next visitor arrives', () => {
    const now = Date.now();
    const { rerender } = render(card(result(), now, { test: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    rerender(card(result({ scanId: 'next', receiptOffer: undefined }), now, { test: true }));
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
