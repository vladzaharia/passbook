import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CONFIG, fresh } from '../fixtures.test-support.ts';
import type { KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';

vi.mock('../../../ui/qr-tile.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ui/qr-tile.tsx')>()),
  QrTile: ({ value }: { value: string }) => <span data-testid="receipt-qr">{value}</span>,
}));

const brand = { name: 'Rain City Fit', logoUrl: null };

it('shows only the current pass receipt after a deliberate tap', () => {
  const locator = '0123456789abcdef0123456789abcdef';
  const state = fresh({ ...CONFIG, mode: 'test' });
  const view = {
    screen: 'welcome',
    card: { band: 'in' },
    receiptOffer: true,
  } as const;
  const arrival = (receiptLocator: string | undefined) => ({
    ...state,
    screen: {
      s: 'view' as const,
      view: { ...view, receiptLocator },
      since: state.now,
      via: 'pass' as const,
      picked: [],
    },
  });
  const controller = { dispatch: vi.fn(), read: vi.fn() };
  const stage = (next: KioskState) => (
    <KioskStage state={next} controller={controller} brand={brand} />
  );
  const ui = render(stage(arrival(undefined)));
  expect(ui.queryByTestId('kiosk-receipt-offer')).toBeNull();
  const update = (next: KioskState) => ui.rerender(stage(next));
  update(arrival(locator.toUpperCase()));
  expect(ui.queryByTestId('kiosk-receipt-offer')).toBeNull();
  update(arrival(locator));
  expect(ui.queryByTestId('receipt-qr')).toBeNull();
  fireEvent.click(ui.getByTestId('kiosk-receipt-offer'));
  expect(controller.dispatch).toHaveBeenCalledWith({ type: 'receiptOffer', epoch: state.epoch });
  update({
    ...state,
    epoch: state.epoch + 1,
    screen: { s: 'profile', step: 'receipt', locator, until: Date.now() + 15_000 },
  });
  expect(ui.getByTestId('receipt-qr').textContent).toBe(
    `${location.origin}/account#receipt=${locator}`,
  );
  update({ ...state, epoch: state.epoch + 2 });
  expect(ui.queryByTestId('receipt-qr')).toBeNull();
});
