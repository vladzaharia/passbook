import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { fixtureInput, fixtureOutcome, fixtureState } from '../../machine/fixtures.test-support.ts';
import { OfferHost } from '../../result/success-offers.tsx';
import { RecordScan } from './record.tsx';
import { ctx, desk, PASS, session } from './record-test-fixtures.ts';

const checkIn = { id: 'check_in', label: 'Check in', kind: 'check_in' as const };
const receiptLocator = '0123456789abcdef0123456789abcdef';
vi.mock('../../../ui/qr-tile.tsx', () => ({
  QrTile: ({ value }: { value: string }) => <span data-testid="qr">{value}</span>,
}));

describe('the operator’s winning result', () => {
  beforeAll(() => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
  });
  afterEach(() => vi.useRealTimers());
  function present() {
    const profileView = vi
      .fn<ScanApi['profileView']>()
      .mockResolvedValueOnce({
        step: 'display',
        use: 'once',
        receiptId: 'view',
        expiresAt: Date.now() + 15000,
        outputs: [{ output: 'city', value: 'Seattle' }],
      })
      .mockResolvedValue({ step: 'unchanged' });
    const profileOutcome = vi.fn();
    const staff = { ...session, scanner: { ...session.scanner, mode: 'test' } } as ScanSession;
    const c = ctx({ api: { profileView, profileOutcome } as unknown as ScanApi, session: staff });
    const outcome = fixtureOutcome('ok', null, {
      action: checkIn,
      optionalView: true,
      scanId: 'visit',
      at: Date.now(),
    });
    const view = (next: ScanSession = staff, other = outcome, online = true) => {
      const since = other.at ?? 0;
      const scanState = fixtureState({
        online,
        card: { phase: 'up', kind: 'result', id: other.scanId ?? '' },
        loop: {
          s: 'verdict',
          input: fixtureInput(),
          outcome: other,
          card: null,
          since,
          closeAt: null,
          settleAt: null,
          openFrom: since,
          next: null,
        },
      });
      return (
        <OfferHost state={scanState} session={next} dispatch={vi.fn()}>
          <RecordScan
            ctx={{ ...c, session: next, scanState }}
            passId={PASS}
            desk={desk}
            outcome={other}
          />
        </OfferHost>
      );
    };
    const ui = render(view());
    return { ui, view, staff, outcome, profileView, profileOutcome, c };
  }
  it('loads only after a click, never submits a verdict and clears on operator change', async () => {
    const f = present();
    expect(f.profileView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Shared details' }));
    await screen.findByText('Seattle');
    expect(f.profileView).toHaveBeenCalledWith(
      'visit',
      { operation: 'optional' },
      expect.anything(),
    );
    expect(screen.queryByRole('button', { name: 'Match' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mismatch' })).not.toBeInTheDocument();
    f.ui.rerender(f.view({ ...f.staff, staff: { id: 'other', name: 'Robin', role: 'manager' } }));
    expect(screen.queryByText('Seattle')).not.toBeInTheDocument();
    expect(f.profileOutcome).not.toHaveBeenCalled();
    expect(f.c.machine).not.toHaveBeenCalled();
    f.ui.rerender(f.view(f.staff, { ...f.outcome, replay: true }));
    expect(screen.queryByRole('button', { name: 'Shared details' })).not.toBeInTheDocument();
  });
  it('shows a voluntary account QR only on the original visit, even on a record without a photo', () => {
    const f = present();
    const outcome = fixtureOutcome('ok', null, {
      action: checkIn,
      receiptOffer: true,
      receiptLocator,
      at: Date.now(),
    });
    f.ui.rerender(f.view(f.staff, { ...outcome, scanId: 'second' }));
    expect(screen.queryByTestId('qr')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    expect(screen.getByTestId('qr').textContent).toBe(
      `${location.origin}/account#receipt=${receiptLocator}`,
    );
    f.ui.rerender(
      f.view({ ...f.staff, csrfToken: 'new-session' }, { ...outcome, scanId: 'second' }),
    );
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Visit receipt' })).toBeNull();
    f.ui.rerender(f.view(f.staff, { ...outcome, scanId: 'third', replay: true }));
    expect(screen.queryByRole('button', { name: 'Visit receipt' })).toBeNull();
    expect(f.profileView).not.toHaveBeenCalled();
  });

  it('keeps the original cap and clears both actions when the next guest arrives', () => {
    vi.useFakeTimers();
    const f = present();
    const outcome = { ...f.outcome, scanId: 'one', receiptOffer: true as const, receiptLocator };
    f.ui.rerender(f.view(f.staff, outcome));
    act(() => vi.advanceTimersByTime(14_999));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    expect(screen.getByTestId('qr')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Shared details' })).toBeNull();
    const next = { ...outcome, scanId: 'two', at: Date.now() };
    f.ui.rerender(f.view(f.staff, next));
    fireEvent.click(screen.getByRole('button', { name: 'Visit receipt' }));
    f.ui.rerender(f.view(f.staff, { ...next, scanId: 'three', replay: true }));
    expect(screen.queryByRole('button', { name: 'Visit receipt' })).toBeNull();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(f.profileView).not.toHaveBeenCalled();
  });
  it('denies optional details to unnamed, customer, kiosk and read-only visits', () => {
    const f = present();
    for (const [i, actor] of [
      { ...f.staff, staff: null },
      { ...f.staff, staff: { ...f.staff.staff!, role: 'door' as const } },
      { ...f.staff, scanner: { ...f.staff.scanner!, deviceRole: 'customer' as const } },
      { ...f.staff, scanner: { ...f.staff.scanner!, deviceRole: 'kiosk' as const } },
      {
        ...f.staff,
        scanner: {
          ...f.staff.scanner!,
          settings: { ...f.staff.scanner!.settings, staffSignIn: false },
        },
      },
    ].entries()) {
      f.ui.rerender(f.view(actor, { ...f.outcome, scanId: String(i) }));
      expect(screen.queryByRole('button', { name: 'Shared details' })).toBeNull();
    }
    expect(f.profileView).not.toHaveBeenCalled();
  });
  it('cleans up immediately when the page hides, and keeps the original verdict', async () => {
    const f = present();
    fireEvent.click(screen.getByRole('button', { name: 'Shared details' }));
    await screen.findByText('Seattle');
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(screen.queryByText('Seattle')).not.toBeInTheDocument();
    expect(screen.getByTestId('scan-verdict')).toHaveTextContent('Checked in');
    expect(f.profileOutcome).not.toHaveBeenCalled();
  });
});
