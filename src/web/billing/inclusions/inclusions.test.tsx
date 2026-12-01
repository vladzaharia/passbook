import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS, presetValues } from '@/shared/contracts/entitlements.ts';
import { FEATURE_GROUPS } from '@/web/admin/orgs/features/values.ts';
import { InclusionsByArea } from './inclusions.tsx';
import type { InclusionItem } from './item.ts';

const base = presetValues('standard');
const items = (over: Partial<Record<string, InclusionItem['value']>> = {}): InclusionItem[] =>
  ENTITLEMENT_KEYS.map((key) => ({
    key,
    value: key in over ? (over[key] as InclusionItem['value']) : base[key],
    source: key in over ? 'override' : 'preset',
  }));

describe('InclusionsByArea', () => {
  it('lists areas in FEATURE_GROUPS order', () => {
    render(<InclusionsByArea mode="admin" items={items()} />);
    const titles = [...document.querySelectorAll('details')].map((d) => d.dataset.group);
    expect(titles).toEqual(FEATURE_GROUPS.map((g) => g.title));
  });

  it('customer mode opens every area and leaves off values out', () => {
    render(<InclusionsByArea mode="customer" items={items({ 'wallet.google': 0 })} />);
    expect(document.querySelector('details')).toBeNull();
    const list = screen.getByRole('list', { name: 'Wallets and delivery' });
    expect(within(list).queryByText('Google Wallet')).toBeNull();
    expect(screen.queryByText('Override')).toBeNull();
  });

  it('never lists a block list as an inclusion, and does not count it', () => {
    render(<InclusionsByArea mode="customer" items={items()} />);
    expect(screen.queryByText('Blocked pass styles')).toBeNull();
  });

  it('admin mode collapses areas with counts and source pills', () => {
    render(
      <InclusionsByArea
        mode="admin"
        items={items({ 'api.keys': 3 })}
        renderAction={(i) => <button type="button">Edit {i.key}</button>}
      />,
    );
    const api = document.querySelector('details[data-group="API"]') as HTMLDetailsElement;
    expect(api.open).toBe(false);
    expect(api.querySelector('summary')?.textContent).toMatch(/^API · \d+ on · 1 changed$/);
    expect(within(api).getByText('Override')).toBeTruthy();
    expect(within(api).getAllByText('Plan').length).toBeGreaterThan(0);
    expect(within(api).getByRole('button', { name: 'Edit api.keys' })).toBeTruthy();
  });

  it('renders a key with no icon without one', () => {
    render(<InclusionsByArea mode="admin" items={items()} />);
    const row = document.querySelector('[data-row-id="ai.credits"]') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.querySelector('[data-row-icon]')).toBeNull();
    const keys = document.querySelector('[data-row-id="api.keys"]') as HTMLElement;
    expect(keys.querySelector('[data-row-icon="api-keys"]')).not.toBeNull();
  });
});
