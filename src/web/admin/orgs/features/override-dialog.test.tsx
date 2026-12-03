import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EntitlementItemDto } from '@/shared/contracts/entitlement-admin.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { OverrideDialog } from './override-dialog.tsx';

installDomShims();

const item = (key: EntitlementItemDto['key'], presetValue: EntitlementItemDto['value']) =>
  ({
    key,
    value: presetValue,
    presetValue,
    source: 'preset',
    note: null,
    expiresAt: null,
  }) as EntitlementItemDto;

const show = (i: EntitlementItemDto) =>
  render(
    <OverrideDialog
      item={i}
      presetLabel="Season Pass"
      now={0}
      timeZone="America/Los_Angeles"
      onClose={() => {}}
      onContinue={() => {}}
    />,
  );

describe('OverrideDialog subtitle', () => {
  it('names the options of a split feature, not the raw value', () => {
    show(item('scanning.rules', 'inout'));
    expect(
      screen.getByText('Replaces the Season Pass value: Check-in, Check-out.'),
    ).toBeInTheDocument();
  });
  it('reads All connectors and None', () => {
    show(item('connectors', ['*']));
    expect(screen.getByText('Replaces the Season Pass value: All connectors.')).toBeInTheDocument();
  });
  it('keeps the plain value for other features', () => {
    show(item('print', 1));
    expect(screen.getByText('Replaces the Season Pass value, On.')).toBeInTheDocument();
  });

  it('titles the block list Pass styles and lists what stays allowed', () => {
    show(item('templates.stylesBlocked', ['coupon']));
    expect(screen.getByText('Override Pass styles')).toBeInTheDocument();
    expect(screen.getByText(/^Replaces the Season Pass value: /).textContent).not.toContain(
      'Coupons',
    );
  });
});
