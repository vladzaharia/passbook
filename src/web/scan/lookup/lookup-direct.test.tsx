import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { fixtureCard, fixtureOutcome } from '../machine/fixtures.test-support.ts';
import { LookupPanel } from './lookup-panel.tsx';
import { LookupSheet } from './lookup-sheet.tsx';

const base = fixtureCard();
const card = fixtureCard({
  actions: base.actions.slice(0, 1).map((a) => ({
    ...a,
    id: 'check_in',
    label: 'Check in',
    kind: 'check_in',
    amount: null,
  })),
});
const row = (title: string, over: Record<string, unknown> = {}) => ({
  passId: `${card.passId}-${title}`,
  title,
  subtitle: null,
  templateName: 'Ticket',
  status: 'active' as const,
  maskedEmail: null,
  photoUrl: null,
  doorState: null,
  lastScanAt: null,
  ...over,
});

function setup(
  items: ReturnType<typeof row>[],
  props: Record<string, unknown> = {},
  inline = false,
) {
  const lookup = vi.fn<ScanApi['lookup']>().mockResolvedValue({ items, more: false });
  const resolve = vi.fn<ScanApi['resolve']>().mockResolvedValue({
    ...fixtureOutcome('ready', 'choose'),
    kind: 'ready',
    reason: 'choose',
    card,
  });
  const api = { lookup, resolve } as unknown as ScanApi;
  const onCheckIn = vi.fn();
  const common = { open: true, api, onCheckIn, onCode: vi.fn(), ...props };
  render(
    inline ? <LookupPanel {...common} inline /> : <LookupSheet {...common} onClose={vi.fn()} />,
  );
  return { lookup, resolve, onCheckIn, user: userEvent.setup() };
}
const type = (user: ReturnType<typeof userEvent.setup>, v: string) =>
  user.type(screen.getByRole('textbox', { name: 'Name, email or code' }), v);

describe('one-tap check-in from lookup results', () => {
  it('checks in from the row button without a confirm view', async () => {
    const { user, onCheckIn, resolve } = setup([row('Anna'), row('Ben')]);
    await type(user, 'Ann');
    const buttons = await screen.findAllByRole('button', { name: /^Check in / });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0] as HTMLElement);
    await waitFor(() => expect(onCheckIn).toHaveBeenCalledExactlyOnceWith(card, 'check_in'));
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({ input: { passId: `${card.passId}-Anna`, method: 'manual' } }),
      expect.anything(),
    );
    expect(screen.queryByRole('heading', { name: 'Anna' })).toBeNull();
  });

  it('checks in by pass id with no resolve at the door', async () => {
    const onGo = vi.fn();
    const { user, resolve, onCheckIn } = setup([row('Anna'), row('Ben')], { onGo });
    await type(user, 'Ann');
    await user.click(await screen.findByRole('button', { name: 'Check in Anna' }));
    await waitFor(() => expect(onGo).toHaveBeenCalledExactlyOnceWith(`${card.passId}-Anna`));
    expect(resolve).not.toHaveBeenCalled();
    expect(onCheckIn).not.toHaveBeenCalled();
  });

  it('disables the other buttons while one check-in is in flight', async () => {
    const { user, resolve } = setup([row('Anna'), row('Ben')]);
    resolve.mockImplementation(() => new Promise(() => undefined));
    await type(user, 'Ann');
    const buttons = await screen.findAllByRole('button', { name: /^Check in / });
    await user.click(buttons[0] as HTMLElement);
    await waitFor(() => expect(buttons[1]).toBeDisabled());
    expect(resolve).toHaveBeenCalledOnce();
  });

  it('shows a pill and no button when the guest cannot be checked in', async () => {
    const { user } = setup([row('Void', { status: 'voided' }), row('Inside', { doorState: 'in' })]);
    await type(user, 'Ann');
    await screen.findByText('voided');
    expect(screen.getByText('In')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Check/ })).toBeNull();
  });

  it('offers Check out for a guest who is in when the event allows re-entry', async () => {
    const { user } = setup([row('Inside', { doorState: 'in' })], { reentry: true });
    await type(user, 'Ins');
    expect(await screen.findByRole('button', { name: /^Check out / })).toBeVisible();
  });

  it('a single name match on Enter checks in at once', async () => {
    const { user, resolve, onCheckIn } = setup([row('Anna')]);
    resolve.mockResolvedValueOnce({
      ...fixtureOutcome('refused', 'not_found'),
      kind: 'refused',
      reason: 'not_found',
    });
    await type(user, 'Anna{Enter}');
    await waitFor(() => expect(onCheckIn).toHaveBeenCalledExactlyOnceWith(card, 'check_in'));
  });

  it('a single name match on Enter at the door resolves only the typed text, then goes by pass id', async () => {
    const onGo = vi.fn();
    const { user, resolve, onCheckIn } = setup([row('Anna')], { onGo });
    resolve.mockResolvedValueOnce({
      ...fixtureOutcome('refused', 'not_found'),
      kind: 'refused',
      reason: 'not_found',
    });
    await type(user, 'Anna{Enter}');
    await waitFor(() => expect(onGo).toHaveBeenCalledExactlyOnceWith(`${card.passId}-Anna`));
    expect(resolve).toHaveBeenCalledOnce();
    expect(onCheckIn).not.toHaveBeenCalled();
  });

  it('assign mode has no button', async () => {
    const { user } = setup([row('Anna')], { onPass: vi.fn() });
    await type(user, 'Ann');
    await screen.findByRole('button', { name: /Anna/ });
    expect(screen.queryByRole('button', { name: /^Check in / })).toBeNull();
  });

  it('the operator panel keeps rows without a button', async () => {
    const { user } = setup([row('Anna')], {}, true);
    await type(user, 'Ann');
    await screen.findByRole('button', { name: /Anna/ });
    expect(screen.queryByRole('button', { name: /^Check in / })).toBeNull();
  });
});
