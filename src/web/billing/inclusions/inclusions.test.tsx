import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const area = (title: string) => document.querySelector(`[data-group="${title}"]`) as HTMLElement;

describe('InclusionsByArea', () => {
  it('is one card with the total and one collapsed row per area, in FEATURE_GROUPS order', () => {
    render(<InclusionsByArea mode="admin" items={items()} />);
    expect(screen.getByRole('heading', { name: /Everything included/ }).textContent).toContain(
      String(ENTITLEMENT_KEYS.length),
    );
    const titles = [...document.querySelectorAll('[data-group]')].map(
      (d) => (d as HTMLElement).dataset.group,
    );
    expect(titles).toEqual(FEATURE_GROUPS.map((g) => g.title));
    for (const b of screen.getAllByRole('button', { expanded: false })) {
      expect(b.getAttribute('aria-controls')).toBeTruthy();
    }
  });

  it('customer: the footer rule is one row at the end of Brand and identity', () => {
    render(<InclusionsByArea mode="customer" items={items()} footer="quiet" />);
    const brand = within(screen.getByRole('list', { name: 'Brand and identity' }));
    const rows = brand.getAllByRole('listitem');
    expect(rows.filter((li) => li.dataset.rowId === 'footer')).toHaveLength(1);
    expect(rows.at(-1)?.dataset.rowId).toBe('footer');
    expect(within(rows.at(-1) as HTMLElement).getByText('Footer')).toBeVisible();
  });

  it('summarises an area: changed first, the dots and N of M; never 0 changed', () => {
    render(<InclusionsByArea mode="admin" items={items({ 'api.keys': 3 })} />);
    const api = area('API');
    expect(api.textContent).toMatch(/1 changed · 3 API keys/);
    expect(api.textContent).toMatch(/\d of 6/);
    expect(api.querySelectorAll('[aria-hidden] > span')).toHaveLength(6);
    expect(area('Data').textContent).not.toMatch(/0 changed/);
  });

  it('expands one area with its rows, source pills and the action slot; Expand all and Collapse all', async () => {
    render(
      <InclusionsByArea
        mode="admin"
        items={items({ 'api.keys': 3 })}
        renderAction={(i) => <button type="button">Edit {i.key}</button>}
      />,
    );
    const api = area('API');
    expect(within(api).queryByRole('button', { name: 'Edit api.keys' })).toBeNull();
    await userEvent.click(within(api).getByRole('button', { name: /^API/ }));
    expect(within(api).getByText('Override')).toBeTruthy();
    expect(within(api).queryByText('Plan')).toBeNull();
    expect(within(api).getByRole('button', { name: 'Edit api.keys' })).toBeTruthy();
    expect(within(api).getByRole('button', { name: /^API/ }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getAllByRole('list')).toHaveLength(FEATURE_GROUPS.length);
    await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.queryAllByRole('list')).toHaveLength(0);
  });

  it('customer mode opens every area, leaves off values out and shows no pills', () => {
    render(<InclusionsByArea mode="customer" items={items({ 'wallet.google': 0 })} />);
    expect(screen.queryByRole('button')).toBeNull();
    const list = screen.getByRole('list', { name: 'Wallets and delivery' });
    expect(within(list).queryByText('Google Wallet')).toBeNull();
    expect(screen.queryByText('Override')).toBeNull();
    expect(
      screen
        .getByRole('region', { name: 'Wallets and delivery' })
        .querySelector('[data-row-icon="area-wallets"]'),
    ).not.toBeNull();
  });

  it('never lists a block list as an inclusion', () => {
    render(<InclusionsByArea mode="customer" items={items()} />);
    expect(screen.queryByText('Blocked pass styles')).toBeNull();
  });

  it('keeps each row icon and ignores items outside every area', async () => {
    const odd = [
      ...items(),
      { key: 'mystery.key', value: 1, source: 'preset' } as unknown as InclusionItem,
    ];
    render(<InclusionsByArea mode="admin" items={odd} />);
    await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    const row = document.querySelector('[data-row-id="ai.credits"]') as HTMLElement;
    expect(row.querySelector('[data-row-icon]')).not.toBeNull();
    const keys = document.querySelector('[data-row-id="api.keys"]') as HTMLElement;
    expect(keys.querySelector('[data-row-icon="api-keys"]')).not.toBeNull();
  });

  it('customer: day counts read as spans and a billed allowance replaces No limit', () => {
    render(
      <InclusionsByArea
        mode="customer"
        items={items({ 'scans.retentionDays': 183, 'passes.live': null })}
        included={{ 'passes.live': 7500 }}
      />,
    );
    const scans = document.querySelector('[data-row-id="scans.retentionDays"]') as HTMLElement;
    expect(scans.textContent).toContain('6 months');
    const live = document.querySelector('[data-row-id="passes.live"]') as HTMLElement;
    expect(live.textContent).toContain('7,500 included');
    expect(live.textContent).not.toContain('No limit');
  });

  it('one row per option, like a flag; limited connectors name their recipes', () => {
    render(
      <InclusionsByArea
        mode="customer"
        items={items({ nfc: 'secure', connectors: ['demo', 'csv-url/sheet'], api: 'read' })}
      />,
    );
    const row = (id: string) => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement;
    expect(row('nfc#basic').textContent).toContain('On');
    expect(row('nfc#secure').textContent).toContain('Secure NFC tags');
    expect(row('api#read').textContent).toContain('API read');
    expect(row('api#full')).toBeNull();
    expect(row('scanning.rules#basic').textContent).toContain('Check-in');
    expect(row('connectors#csv-url').textContent).toContain('sheet');
    expect(row('connectors#*')).toBeNull();
    expect(document.querySelector('[data-row-id="nfc"]')).toBeNull();
  });

  it('All connectors on: that one row, no per-type rows', () => {
    render(<InclusionsByArea mode="customer" items={items({ connectors: ['*'] })} />);
    expect(document.querySelector('[data-row-id="connectors#*"]')).not.toBeNull();
    expect(document.querySelector('[data-row-id="connectors#demo"]')).toBeNull();
  });

  it('shows the source pill only on the option lines that differ from the plan', async () => {
    const plan = presetValues('standard');
    const rules = items().map((i) =>
      i.key === 'scanning.rules'
        ? {
            ...i,
            value: 'inout' as const,
            planValue: 'basic' as const,
            source: 'override' as const,
          }
        : { ...i, planValue: plan[i.key] },
    );
    render(<InclusionsByArea mode="admin" items={rules} />);
    await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    const pill = (id: string) =>
      within(document.querySelector(`[data-row-id="${id}"]`) as HTMLElement).queryByText(
        'Override',
      );
    expect(pill('scanning.rules#inout')).not.toBeNull();
    expect(pill('scanning.rules#basic')).toBeNull();
  });

  it('counts option lines in an area header', () => {
    render(<InclusionsByArea mode="admin" items={items({ api: 'read' })} />);
    expect(area('API').textContent).toMatch(/\d of 6/);
  });
});
