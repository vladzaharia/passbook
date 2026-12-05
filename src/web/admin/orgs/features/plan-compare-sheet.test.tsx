import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import { presetValues } from '@/shared/contracts/entitlements.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { PlanCompareSheet } from './plan-compare-sheet.tsx';

installDomShims();

const plan = (preset: string, over: PresetOptionDto['values']): PresetOptionDto => ({
  preset,
  label: preset,
  orgCount: 0,
  values: { ...presetValues('standard'), ...over },
});

describe('PlanCompareSheet', () => {
  it('has one row per option, checked or dashed per plan', () => {
    render(
      <PlanCompareSheet
        plans={[
          plan('a', { nfc: 'basic', connectors: ['demo/x'] }),
          plan('b', { nfc: 'secure', connectors: ['*'] }),
        ]}
        current="a"
        picked="a"
        updatedAt={null}
        onClose={() => {}}
      />,
    );
    const cells = (name: string) => {
      const th = screen.getByRole('rowheader', { name });
      return within(th.closest('tr') as HTMLElement).getAllByRole('cell');
    };
    expect(cells('Secure NFC tags').map((c) => c.textContent)).toEqual([
      '—Not included',
      'Included',
    ]);
    expect(cells('Basic NFC tags').map((c) => c.textContent)).toEqual(['Included', 'Included']);
    expect(cells('Check-in')[0]?.textContent).toBe('Included');
    expect(cells('Demo')[0]?.textContent).toBe('x');
    expect(screen.queryByRole('rowheader', { name: 'NFC tags' })).toBeNull();
    for (const label of ['API write', 'Check-out', 'Coupons'])
      expect(screen.getByRole('rowheader', { name: label })).toBeTruthy();
  });

  it('picks a plan and closes, never offering the picked one', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(
      <PlanCompareSheet
        plans={[plan('a', {}), plan('b', {})]}
        current="a"
        picked="a"
        updatedAt={null}
        onClose={onClose}
        onPick={onPick}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Pick a' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pick b' }));
    expect(onPick).toHaveBeenCalledWith('b');
    expect(onClose).toHaveBeenCalled();
  });
});
