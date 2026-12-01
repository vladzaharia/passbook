import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { PRINT_COPY } from '@/shared/copy/print.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { PrintCard } from './print-card.tsx';

const pass = {
  id: 'p1',
  orgId: 'o1',
  status: 'active',
  removedAt: null,
} as unknown as PassDetailDto;
const on = { on: true, source: 'template' };
const print = (over: Record<string, unknown> = {}) => ({
  id: 'pr1',
  passId: 'p1',
  generation: 1,
  status: 'active',
  passVersion: 1,
  stale: false,
  createdAt: 1_800_000_000_000,
  voidedAt: null,
  voidCause: null,
  claimedAt: null,
  size: 'cr80',
  ...over,
});
const handlers = (prints: unknown[]) => ({
  '/api/v1/passes/p1/channels': () =>
    json({
      effective: { mobile: on, apple: on, google: on, samsung: on, nfc: on, paper: on },
      levels: Object.fromEntries(
        ['mobile', 'apple', 'google', 'samsung', 'paper', 'nfc'].map((c) => [c, []]),
      ),
      overrides: {},
      replace: { supported: true, owed: false, blocked: null, lastDigital: [], windows: [] },
    }),
  '/api/v1/passes/p1/prints': () => json({ prints }),
});
const show = (prints: unknown[]) =>
  renderTags(<PrintCard pass={pass} readOnly={false} />, handlers(prints));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('Card faces', () => {
  it('prints the front and the back as per-face PDFs', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    show([print()]);
    await user.click(await screen.findByRole('button', { name: 'Print front' }));
    expect(open).toHaveBeenLastCalledWith(
      '/api/v1/passes/p1/print/pdf?face=front',
      '_blank',
      'noopener,noreferrer',
    );
    await user.click(screen.getByRole('button', { name: 'Print back' }));
    expect(open).toHaveBeenLastCalledWith(
      '/api/v1/passes/p1/print/pdf?face=back',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('turns only the back 180 degrees, and remembers the choice', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    const first = show([print()]);
    await user.click(await screen.findByRole('checkbox', { name: PRINT_COPY.turn }));
    await user.click(screen.getByRole('button', { name: 'Print back' }));
    expect(open).toHaveBeenLastCalledWith(
      '/api/v1/passes/p1/print/pdf?face=back&turn=180',
      '_blank',
      'noopener,noreferrer',
    );
    await user.click(screen.getByRole('button', { name: 'Print front' }));
    expect(open).toHaveBeenLastCalledWith(
      '/api/v1/passes/p1/print/pdf?face=front',
      '_blank',
      'noopener,noreferrer',
    );
    first.unmount();
    show([print()]);
    expect(await screen.findByRole('checkbox', { name: PRINT_COPY.turn })).toBeChecked();
  });

  it('links the guide and the calibration card for the size', async () => {
    show([print({ size: 'cr80p' })]);
    const guide = await screen.findByRole('link', { name: PRINT_COPY.guide });
    expect(guide).toHaveAttribute('href', expect.stringContaining('card-printer-smart-21'));
    expect(screen.getByRole('link', { name: PRINT_COPY.calibration })).toHaveAttribute(
      'href',
      '/api/v1/orgs/o1/print-designs/calibration.pdf?size=cr80p',
    );
  });

  it('says Card for a card size and Paper otherwise, with no card tools for paper', async () => {
    const card = show([print()]);
    expect(await screen.findByRole('heading', { name: 'Card' })).toBeInTheDocument();
    card.unmount();
    show([print({ size: 'a4' })]);
    expect(await screen.findByRole('heading', { name: 'Paper' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: PRINT_COPY.turn })).toBeNull();
    expect(screen.queryByRole('link', { name: PRINT_COPY.guide })).toBeNull();
  });

  it('shows Added to a phone only for a claimed print', async () => {
    const claimed = show([print({ claimedAt: 1_800_000_100_000 })]);
    expect(await screen.findByText(PRINT_COPY.addedToPhone)).toBeInTheDocument();
    claimed.unmount();
    show([print()]);
    await screen.findByText(PRINT_COPY.printed(1));
    await waitFor(() => expect(screen.queryByText(PRINT_COPY.addedToPhone)).toBeNull());
  });
});
