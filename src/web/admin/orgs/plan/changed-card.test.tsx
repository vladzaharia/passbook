import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { ChangedCard } from './changed-card.tsx';
import type { ChangedRow } from './changed-rows.ts';

installDomShims();

const NOW = Date.UTC(2026, 10, 27, 12);
const row: ChangedRow = {
  kind: 'override',
  key: 'api.keys',
  planValue: 2,
  value: 10,
  note: 'Pilot',
  expiresAt: Date.UTC(2026, 11, 27, 10, 53),
  expired: false,
};
const KEYS: EntitlementKey[] = [
  'api.keys',
  'webhooks.endpoints',
  'connections',
  'templates',
  'scanning.devices',
  'scanning.staff',
  'scanning.zones',
  'messages.perDay',
  'messages.rules',
  'members',
  'domains',
  'ai.credits',
];
const many = (n: number): ChangedRow[] =>
  KEYS.slice(0, n).map((key) => ({ ...row, key, expiresAt: null }) as ChangedRow);

const props = { timeZone: 'UTC', onEdit: vi.fn(), onReset: vi.fn(), now: NOW };

describe('ChangedCard', () => {
  it('shows one line per changed option, not the bundled value', () => {
    const nfc: ChangedRow = { ...row, key: 'nfc', planValue: 'basic', value: 'secure' };
    render(<ChangedCard rows={[nfc]} {...props} />);
    const r = document.querySelector('[data-row-id="nfc"]') as HTMLElement;
    expect(within(r).getByText('Secure NFC tags')).toBeTruthy();
    expect(within(r).queryByText('Basic NFC tags')).toBeNull();
    expect(r.querySelector('s')?.textContent).toBe('Off');
  });

  it('shows the designed empty state with the plan name and a zero count', () => {
    render(<ChangedCard rows={[]} {...props} planName="Season Pass" />);
    expect(screen.getByText('Nothing changed for this org.')).toBeTruthy();
    expect(screen.getByText('It gets exactly what Season Pass includes.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('counts rows in the header, struck plan value then new value, note and end in the org zone', () => {
    render(<ChangedCard rows={[row]} {...props} timeZone="America/Los_Angeles" />);
    expect(screen.getByRole('heading', { name: /Changed for this org/ }).textContent).toContain(
      '1',
    );
    const r = document.querySelector('[data-row-id="api.keys"]') as HTMLElement;
    expect(r.querySelector('s')?.textContent).toBe('2');
    expect(within(r).getByText('10')).toBeTruthy();
    expect(within(r).getByText('Override')).toBeTruthy();
    expect(r.textContent).toContain('Pilot · Until Dec 27, 2026, 2:53 AM');
    expect(r.querySelector('[data-row-icon="api-keys"]')).not.toBeNull();
  });

  it('words flag and level values through formatValue, never raw', () => {
    render(
      <ChangedCard
        rows={[
          { ...row, key: 'wallet.google', planValue: 0, value: 1 },
          { ...row, key: 'api.rateTier', planValue: 't60', value: 't600' },
          { ...row, key: 'members', planValue: 5, value: null },
        ]}
        {...props}
      />,
    );
    const change = (key: string) => {
      const from = document.querySelector(`[data-row-id="${key}"] s`);
      return [from?.textContent, from?.parentElement?.lastElementChild?.textContent];
    };
    expect(change('wallet.google')).toEqual(['Off', 'On']);
    expect(change('api.rateTier')).toEqual(['60 a minute', '600 a minute']);
    expect(change('members')).toEqual(['5', 'No limit']);
  });

  it('says No end date and warns when an end is within three days', () => {
    render(
      <ChangedCard
        rows={[
          { ...row, expiresAt: null },
          { ...row, key: 'connections', expiresAt: NOW + 2 * 86_400_000 },
        ]}
        {...props}
      />,
    );
    expect(screen.getByText(/No end date/)).toBeTruthy();
    expect(screen.getByText('Ends in 2 days')).toBeTruthy();
  });

  it('calls Edit and Reset with the key', async () => {
    const onEdit = vi.fn();
    const onReset = vi.fn();
    render(<ChangedCard rows={[row]} {...props} onEdit={onEdit} onReset={onReset} />);
    await userEvent.click(screen.getByRole('button', { name: /^Edit/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Reset/ }));
    expect(onEdit).toHaveBeenCalledWith('api.keys');
    expect(onReset).toHaveBeenCalledWith('api.keys');
  });

  it('marks an expired override with its date, reverses the values, and does not count it', () => {
    render(
      <ChangedCard
        rows={[
          { ...row, expired: true, expiresAt: Date.UTC(2026, 10, 20, 10) },
          { kind: 'hold', channel: 'google', reason: 'Review', at: null },
        ]}
        {...props}
      />,
    );
    expect(screen.getByText('Expired Nov 20, 2026')).toBeTruthy();
    const r = document.querySelector('[data-row-id="api.keys"]') as HTMLElement;
    expect(r.querySelector('s')?.textContent).toBe('10');
    expect(screen.getByRole('button', { name: /^Extend/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Dismiss/ })).toBeTruthy();
    expect(screen.getByText('Held')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Changed for this org/ }).textContent).toContain(
      '1',
    );
  });

  it('shows eight rows and the rest behind Show N more', async () => {
    render(<ChangedCard rows={many(11)} {...props} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    await userEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(11);
    expect(screen.getByRole('button', { name: 'Show fewer' })).toBeTruthy();
  });

  it('drops the source filter once the control is gone', async () => {
    const mixed = [
      ...many(8),
      ...many(2).map((r, i) => ({ ...r, key: KEYS[8 + i], expired: true }) as ChangedRow),
    ];
    const { rerender } = render(<ChangedCard rows={mixed} {...props} />);
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'Expired' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    rerender(<ChangedCard rows={mixed.slice(0, 8)} {...props} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
  });

  it('offers no source filter or Show more at eight rows or fewer', () => {
    render(<ChangedCard rows={many(8)} {...props} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('words reserved kinds with their copy label, never the raw kind', () => {
    render(
      <ChangedCard
        rows={[
          {
            kind: 'doorday',
            id: 'd1',
            label: 'Winter Gala',
            detail: 'Dec 12 to 21',
            key: 'scanning.staff',
            planValue: 30,
            value: 60,
          },
          { kind: 'addon', id: 'a1', label: 'Five more scanners', detail: 'Add-on' },
        ]}
        {...props}
      />,
    );
    expect(screen.getByText('Door day')).toBeTruthy();
    expect(screen.getByText('Add-on', { selector: 'span.inline-flex' })).toBeTruthy();
    expect(screen.queryByText('doorday')).toBeNull();
    expect(screen.queryByText('addon')).toBeNull();
  });

  it('shows a row for an unknown key without an icon and without throwing', () => {
    render(<ChangedCard rows={[{ ...row, key: 'mystery.key' as EntitlementKey }]} {...props} />);
    const r = document.querySelector('[data-row-id="mystery.key"]') as HTMLElement;
    expect(r).not.toBeNull();
    expect(r.querySelector('[data-row-icon]')).toBeNull();
  });

  it('disables Edit and Reset while a save is pending', async () => {
    const onEdit = vi.fn();
    const onReset = vi.fn();
    render(<ChangedCard rows={[row]} {...props} onEdit={onEdit} onReset={onReset} busy />);
    const edit = screen.getByRole('button', { name: /^Edit/ });
    const reset = screen.getByRole('button', { name: /^Reset/ });
    expect(edit).toBeDisabled();
    expect(reset).toBeDisabled();
    await userEvent.click(edit);
    await userEvent.click(reset);
    expect(onEdit).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
  });

  it('prints the raw entries when no line moved, nothing for a reorder', () => {
    const conn = (planValue: string[], value: string[]): ChangedRow => ({
      ...row,
      key: 'connectors',
      planValue,
      value,
    });
    const { unmount } = render(
      <ChangedCard rows={[conn(['demo'], ['demo', 'mystery'])]} {...props} />,
    );
    const r = document.querySelector('[data-row-id="connectors"]') as HTMLElement;
    expect(r.querySelector('s')?.textContent).toBe('demo');
    expect(r.textContent).toContain('demo, mystery');
    unmount();
    render(<ChangedCard rows={[conn(['a', 'b'], ['b', 'a'])]} {...props} />);
    const same = document.querySelector('[data-row-id="connectors"]') as HTMLElement;
    expect(same.querySelector('s')).toBeNull();
  });

  it('heads the block list Pass styles with the allowed ones', () => {
    const styles: ChangedRow = {
      ...row,
      key: 'templates.stylesBlocked',
      planValue: [],
      value: ['coupon'],
    };
    render(<ChangedCard rows={[styles]} {...props} />);
    const r = document.querySelector('[data-row-id="templates.stylesBlocked"]') as HTMLElement;
    expect(within(r).getByText('Pass styles')).toBeTruthy();
    expect(within(r).queryByText('Blocked pass styles')).toBeNull();
  });
});
