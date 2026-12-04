import { readFileSync } from 'node:fs';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { PLAN_ICONS } from '@/generated/plan-icons.ts';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import { ENTITLEMENT_PRESETS, presetValues } from '@/shared/contracts/entitlements.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { PlanPicker } from './plan-picker.tsx';

installDomShims();

const plans: PresetOptionDto[] = ENTITLEMENT_PRESETS.filter((p) => p !== 'developer').map((p) => ({
  preset: p,
  label: PRESET_LABEL[p],
  orgCount: 9,
  values: presetValues(p),
}));

function Harness({ current }: { current: string | null }) {
  const [picked, setPicked] = useState<string | null>(current);
  return <PlanPicker plans={plans} current={current} picked={picked} onPick={setPicked} />;
}

const tile = (name: string) =>
  within(screen.getByRole('radio', { name }).closest('[data-plan-tile]') as HTMLElement);

describe('PlanPicker', () => {
  it('lists the plans in order as one radio group, never the developer sandbox', () => {
    render(<Harness current="standard" />);
    expect(screen.getByRole('radiogroup', { name: 'Plan' })).toBeVisible();
    expect(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual([
      'trial',
      'starter',
      'standard',
      'business',
      'premium',
      'enterprise',
      'legacy',
      'personal',
    ]);
    expect(screen.queryByText('Developer sandbox')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Season Pass' })).toBeChecked();
  });

  it('shows each sold plan tile with its generated icon and accent', () => {
    const planIconCss = readFileSync('src/generated/plan-icons.css', 'utf8');
    render(<Harness current="standard" />);
    const sold = ['trial', 'starter', 'standard', 'business', 'premium', 'enterprise'] as const;
    for (const preset of sold) {
      const face = document.querySelector(`[data-plan-tile="${preset}"]`) as HTMLElement;
      const icon = face.querySelector(`[data-plan-icon="${preset}"]`);
      expect(icon?.querySelector('svg')).not.toBeNull();
      const accent = PLAN_ICONS[preset]?.accent;
      expect(accent).toMatch(/^#[0-9A-F]{6}$/i);
      expect(planIconCss).toContain(`--plan-accent-${preset}: ${accent};`);
    }
  });

  it('shows each plan as aligned limits, what it includes and one footer row', () => {
    render(<Harness current="standard" />);
    const standard = tile('Season Pass');
    const rows = Object.fromEntries(
      standard.getAllByRole('term').map((t) => [t.textContent, t.nextElementSibling?.textContent]),
    );
    expect(rows).toEqual({
      Passes: 'No limit',
      Templates: '10',
      Scanners: '10',
      Members: '8',
      'API keys': '5',
    });
    expect(standard.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      'Apple',
      'Google',
      'Samsung',
      'Paper and card',
      'Basic NFC tags',
    ]);
    expect(standard.getByText('Footer')).toBeVisible();
    expect(standard.getByText('PassBook logo')).toBeVisible();
    // What a plan lacks is left out, not shown dashed.
    expect(tile('Stub').queryByText('Samsung')).toBeNull();
    expect(tile('Stub').getByText('Powered by PassBook, with logo')).toBeVisible();
    expect(tile('All Access').getByText('Footer').nextElementSibling).toHaveTextContent('Nothing');
    expect(tile('Unlimited').getAllByText('No limit').length).toBe(5);
    expect(
      tile('Unlimited')
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual([
      'Apple',
      'Google',
      'Samsung',
      'Paper and card',
      'Basic NFC tags',
      'Secure NFC tags',
    ]);
    expect(screen.queryByRole('button', { name: /Where PassBook shows/ })).toBeNull();
    expect(screen.queryByText(/organization/)).toBeNull();
  });

  it('marks the current plan and moves the pick without moving Current', async () => {
    const user = userEvent.setup();
    render(<Harness current="standard" />);
    expect(screen.getAllByText('Current')).toHaveLength(1);
    await user.click(screen.getByText('All Access'));
    expect(screen.getByRole('radio', { name: 'All Access' })).toBeChecked();
    expect(screen.getAllByText('Current')).toHaveLength(1);
    expect(screen.getByRole('radio', { name: 'Season Pass' })).toHaveAccessibleDescription(
      /Current/,
    );
  });

  it('moves the pick with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<Harness current="standard" />);
    screen.getByRole('radio', { name: 'Season Pass' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Backstage' })).toBeChecked();
  });

  it('has nothing picked and no badge before an org has a plan', () => {
    render(<Harness current={null} />);
    expect(screen.queryByText('Current')).toBeNull();
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
  });
});
