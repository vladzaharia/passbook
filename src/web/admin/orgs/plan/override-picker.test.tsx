import { render, screen } from '@testing-library/react';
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

async function open() {
  const onPick = vi.fn();
  render(<OverridePicker items={items} onPick={onPick} />);
  await userEvent.click(screen.getByRole('combobox'));
  return { onPick, input: screen.getByPlaceholderText('Search features') };
}

describe('OverridePicker', () => {
  it('filters by label', async () => {
    const { input } = await open();
    await userEvent.type(input, 'Google');
    expect(screen.getAllByRole('option').length).toBeLessThan(ENTITLEMENT_KEYS.length / 2);
    expect(screen.getByRole('option', { name: /Google Wallet/ })).toBeTruthy();
  });

  it('filters by area', async () => {
    const { input } = await open();
    await userEvent.type(input, 'Scanning');
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names.length).toBeGreaterThan(5);
    expect(names.some((n) => /Google Wallet/.test(n ?? ''))).toBe(false);
  });

  it('marks an overridden key with its value', async () => {
    await open();
    const marked = screen
      .getAllByRole('option')
      .filter((o) => /Overridden/.test(o.textContent ?? ''));
    expect(marked).toHaveLength(1);
    expect(marked[0]?.textContent).toMatch(/· 7 · Overridden/);
  });

  it('picks with the keyboard and passes the key', async () => {
    const { onPick, input } = await open();
    await userEvent.type(input, 'Google');
    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith('wallet.google');
  });
});
