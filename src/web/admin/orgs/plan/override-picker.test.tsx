import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ENTITLEMENT_KEYS, presetValues } from '@/shared/contracts/entitlements.ts';
import type { InclusionItem } from '@/web/billing/inclusions/item.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { OverridePicker } from './override-picker.tsx';

installDomShims();

const base = presetValues('standard');
const items: InclusionItem[] = ENTITLEMENT_KEYS.map((key) => ({
  key,
  value: key === 'api.keys' ? 7 : base[key],
  source: key === 'api.keys' ? 'override' : 'preset',
}));

async function open(list: readonly InclusionItem[] = items) {
  const onPick = vi.fn();
  render(<OverridePicker items={list} onPick={onPick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add override' }));
  return { onPick, input: screen.getByRole('combobox', { name: 'Find a feature' }) };
}

describe('OverridePicker', () => {
  it('lists every feature once, grouped by area, each with its value', async () => {
    await open();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(ENTITLEMENT_KEYS.length);
    expect(new Set(options.map((o) => o.id)).size).toBe(options.length);
    expect(document.querySelectorAll('[data-area]').length).toBeGreaterThan(4);
    const emails = screen.getByRole('option', { name: /Emails per day/ });
    expect(emails.textContent).toMatch(/5,000$/);
  });

  it('filters by label', async () => {
    const { input } = await open();
    await userEvent.type(input, 'Google');
    expect(screen.getAllByRole('option').length).toBeLessThan(ENTITLEMENT_KEYS.length / 2);
    expect(screen.getByRole('option', { name: /Google Wallet/ })).toBeTruthy();
  });

  it('finds the parent feature by an option label', async () => {
    const { input } = await open();
    for (const [text, feature] of [
      ['Secure NFC', /NFC/],
      ['Check-out', /rules/i],
      ['Shopify', /Connectors/],
      ['Boarding passes', /pass styles|Blocked/i],
    ] as const) {
      await userEvent.clear(input);
      await userEvent.type(input, text);
      const names = screen.getAllByRole('option').map((o) => o.textContent ?? '');
      expect(names.length, text).toBeGreaterThan(0);
      expect(names.length, text).toBeLessThan(4);
      expect(
        names.some((n) => feature.test(n)),
        text,
      ).toBe(true);
    }
  });

  it('filters by area', async () => {
    const { input } = await open();
    await userEvent.type(input, 'Scanning');
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names.length).toBeGreaterThan(5);
    expect(names.some((n) => /Google Wallet/.test(n ?? ''))).toBe(false);
  });

  it('marks an overridden key with its current value', async () => {
    await open();
    const marked = screen.getAllByRole('option').filter((o) => within(o).queryByText('Overridden'));
    expect(marked).toHaveLength(1);
    expect(marked[0]?.textContent).toMatch(/API keysOverridden7$/);
  });

  it('moves with the arrow keys, picks with Enter and passes the key', async () => {
    const { onPick, input } = await open();
    await userEvent.type(input, 'Google');
    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith('wallet.google');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Down moves the active option', async () => {
    const { onPick, input } = await open();
    await userEvent.type(input, 'wallet');
    await userEvent.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id);
    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('shows the no-match state and Clear search restores the list', async () => {
    const { input } = await open();
    await userEvent.type(input, 'zzzz');
    expect(screen.getByText('No feature matches “zzzz”.')).toBeTruthy();
    expect(screen.queryByRole('option')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getAllByRole('option')).toHaveLength(ENTITLEMENT_KEYS.length);
  });

  it('closes on Cancel without picking', async () => {
    const { onPick } = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('lists only the features the server returned, and keys in no group under Other last', async () => {
    const odd = { key: 'mystery.key', value: 1, source: 'preset' } as unknown as InclusionItem;
    const list = [...items.filter((i) => i.key !== 'print'), odd];
    await open(list);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(ENTITLEMENT_KEYS.length);
    expect(screen.queryByRole('option', { name: /Paper and card/ })).toBeNull();
    const areas = [...document.querySelectorAll('[data-area]')].map((a) =>
      a.getAttribute('data-area'),
    );
    expect(areas.at(-1)).toBe('Other');
    expect(screen.getByRole('option', { name: /mystery\.key/ })).toBeTruthy();
  });
});
