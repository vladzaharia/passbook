import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import '../../lib/test-utils.tsx';
import type { GroupSpec } from '../../../shared/contracts/scan-settings-view.ts';
import { withGroupSpecs } from './adapter.ts';
import { HowToScanEditor, ModulesEditor } from './editors.tsx';
import { OPERATOR_VIEW, SCAN_TITLES, SCANNER_VIEW } from './fixtures-scan.ts';
import { GroupGate } from './group-gate.tsx';
import { noop, renderInRouter, renderSheet } from './kit-test-utils.tsx';
import { SecurityCard } from './security-card.tsx';
import type { SettingsView } from './types.ts';

const group = (key: string) => document.querySelector(`[data-group="${key}"]`) as HTMLElement;
const SHOWN = ['lookUp', 'camera', 'acceptedCodes', 'greenlight'];

describe('Scanner and Operator views', () => {
  it('draws every Scanner row: owned, inherited, gated and hidden', async () => {
    await renderSheet({ view: SCANNER_VIEW, titles: SCAN_TITLES });
    for (const key of SHOWN) expect(group(key)).toBeInTheDocument();
    expect(group('lookUp')).toHaveTextContent('Device');
    expect(within(group('lookUp')).getByRole('button', { name: 'Reset to session' })).toBeVisible();
    expect(within(group('camera')).getByRole('button', { name: 'Override' })).toBeVisible();
    expect(group('acceptedCodes')).toHaveTextContent('In: QR, LiveCode · Org ∩ Session');
    expect(within(group('acceptedCodes')).queryByRole('button', { name: /Override/ })).toBeNull();
    expect(document.querySelector('[data-gate]')).toHaveTextContent('Call manager');
    expect(document.querySelector('[data-gate]')).toHaveTextContent('Included from Backstage');
    expect(group('reader')).toBeNull();
    expect(document.querySelector('[data-hidden-groups]')).toHaveTextContent('NFC reader');
    expect(group('network')).toBeNull();
  });

  it('draws every Operator row, with the device override named', async () => {
    await renderSheet({ view: OPERATOR_VIEW, titles: SCAN_TITLES });
    expect(group('lookUp')).toHaveAttribute('data-owned', 'true');
    expect(group('greenlight').querySelector('[data-source="device"]')).toHaveTextContent('Device');
    expect(within(group('greenlight')).queryByRole('button', { name: /Reset/ })).toBeNull();
    expect(group('tags')).toHaveTextContent('Template: Front desk');
    expect(within(group('tags')).queryByRole('button')).toBeNull();
    expect(document.querySelector('[data-hidden-groups]')).toHaveTextContent('Camera, NFC reader');
    expect(group('exitRole')).toBeNull();
  });
});

describe('unknown values from a newer server', () => {
  const swap = (key: string, patch: object): SettingsView => ({
    ...SCANNER_VIEW,
    groups: SCANNER_VIEW.groups.map((g) => (g.key === key ? { ...g, ...patch } : g)),
  });

  it('shows an unknown group source and offers a plain Reset for an unknown parent', async () => {
    await renderSheet({
      view: swap('lookUp', { parentSource: 'unknown' }),
      titles: SCAN_TITLES,
    });
    expect(within(group('lookUp')).getByRole('button', { name: 'Reset' })).toBeVisible();
  });

  it('names an unknown group source "Other"', async () => {
    await renderSheet({ view: swap('camera', { source: 'unknown' }), titles: SCAN_TITLES });
    expect(group('camera').querySelector('[data-source="unknown"]')).toHaveTextContent('Other');
  });

  it('names an unknown field source and a template-owned field', async () => {
    await renderSheet({
      view: swap('lookUp', {
        fields: [
          { key: 'mode', source: 'unknown', value: 'x' },
          { key: 'perHour', source: 'template', value: 1, template: { name: 'Door' } },
        ],
      }),
      titles: SCAN_TITLES,
    });
    const list = group('lookUp').querySelector('[data-field-sources]') as HTMLElement;
    expect(list).toHaveTextContent('Other');
    expect(list).toHaveTextContent('Template: Door');
  });

  it('shows an empty deny as none, in the danger tone', async () => {
    const view = swap('acceptedCodes', {
      effective: [{ label: 'In', value: '', sources: ['org', 'setup'], rule: 'deny' }],
    });
    await renderSheet({ view, titles: SCAN_TITLES });
    expect(group('acceptedCodes')).toHaveTextContent('In: none · Org ∩ Setup');
  });
});

const spec = (over: Partial<GroupSpec> & { key: string }): GroupSpec =>
  ({
    section: 'rules',
    paths: [over.key],
    levels: ['org', 'session'],
    presetable: false,
    schema: z.array(z.string()),
    ...over,
  }) as GroupSpec;

describe('withGroupSpecs', () => {
  const read = { ...SCANNER_VIEW, groups: SCANNER_VIEW.groups.filter((g) => g.key === 'network') };
  const adapt = (value: unknown, security: string, effective?: false) =>
    withGroupSpecs(
      {
        ...read,
        groups: read.groups.map((g) => ({
          ...g,
          value,
          ...(effective === false ? { effective: undefined } : {}),
        })),
      },
      [spec({ key: 'network', security } as never)],
      SCAN_TITLES,
    ).groups[0];

  it('marks a readable security group and keeps the server line', () => {
    const g = adapt(['10.0.0.0/8'], 'cidr_subset');
    expect(g?.security).toBe('cidr_subset');
    expect(g?.presetable).toBe(false);
    expect(g?.effective?.[0]?.rule).toBe('deny');
  });

  it('denies by default on an unknown rule, with no server line', () => {
    const g = adapt(['10.0.0.0/8'], 'future_rule', false);
    expect(g?.security).toBe('unknown');
    expect(g?.effective).toEqual([
      { label: 'Network', value: 'none', sources: ['org'], rule: 'deny' },
    ]);
  });

  it('denies by default on a value that fails the schema', () => {
    const g = adapt('not-a-list', 'cidr_subset', false);
    expect(g?.effective?.[0]).toMatchObject({ rule: 'deny', value: 'none' });
  });

  it('copies presetable onto a plain group', () => {
    const plain = withGroupSpecs(SCANNER_VIEW, [spec({ key: 'camera', presetable: true })]);
    expect(plain.groups.find((g) => g.key === 'camera')?.presetable).toBe(true);
  });
});

describe('GroupGate', () => {
  it('links by href, by router, or calls a handler', async () => {
    const onAction = vi.fn();
    await renderInRouter(
      <>
        <GroupGate title="A" label="Included from X" actionLabel="Compare" href="#plans" />
        <GroupGate title="B" label="Included from X" actionLabel="Go" to={'/other' as never} />
        <GroupGate title="C" label="Included from X" actionLabel="Act" onAction={onAction} />
        <GroupGate title="D" label="Included from X" />
      </>,
    );
    expect(screen.getByRole('link', { name: 'Compare' })).toHaveAttribute('href', '#plans');
    expect(screen.getByRole('link', { name: 'Go' })).toHaveAttribute('href', '/other');
    fireEvent.click(screen.getByRole('button', { name: 'Act' }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(within(screen.getByRole('region', { name: 'D' })).queryByRole('button')).toBeNull();
  });
});

describe('SecurityCard rows', () => {
  it('describes the control by its note and error, and gates a row alone', () => {
    render(
      <SecurityCard
        title="Security"
        dirty={false}
        onSave={noop}
        onDiscard={noop}
        rows={[
          {
            key: 'a',
            label: 'Exit role',
            control: <input aria-label="exit" />,
            note: 'Needs a manager.',
            error: 'Not allowed.',
            effective: [{ label: 'Exit', value: 'Manager', sources: ['org'], rule: 'strictest' }],
          },
          {
            key: 'b',
            label: 'Approvals',
            control: ({ describedBy }) => (
              <input aria-label="approvals" aria-describedby={describedBy} />
            ),
            note: 'Note b.',
          },
          { key: 'c', label: 'Network', control: null, gate: { label: 'Included from Standard' } },
        ]}
      />,
    );
    const wrap = screen.getByRole('group', { name: 'Exit role' });
    const ids = (wrap.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([
      'Needs a manager.',
      'Not allowed.',
    ]);
    expect(screen.getByLabelText('approvals')).toHaveAccessibleDescription('Note b.');
    expect(screen.getByRole('region', { name: 'Network' })).toHaveTextContent(
      'Included from Standard',
    );
  });

  it('reserves the footer and shows Discard and Save only when dirty', () => {
    const { rerender } = render(
      <SecurityCard title="S" rows={[]} dirty={false} onSave={noop} onDiscard={noop} />,
    );
    expect(document.querySelector('[data-security-footer]')).toHaveClass('min-h-12');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    rerender(<SecurityCard title="S" rows={[]} dirty onSave={noop} onDiscard={noop} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeVisible();
    expect(document.querySelector('[data-security-footer]')).toHaveClass('min-h-12');
  });
});

describe('editors', () => {
  it('names the group and reports each switch', () => {
    const onChange = vi.fn();
    render(
      <>
        <ModulesEditor
          label="Modules"
          rows={[{ key: 'clock', label: 'Clock', on: true }]}
          onChange={onChange}
        />
        <HowToScanEditor
          label="How to scan"
          rows={[{ key: 'qr', label: 'QR code', on: false }]}
          onChange={onChange}
        />
      </>,
    );
    fireEvent.click(within(screen.getByRole('group', { name: 'Modules' })).getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith('clock', false);
    fireEvent.click(within(screen.getByRole('group', { name: 'How to scan' })).getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith('qr', true);
  });
});
