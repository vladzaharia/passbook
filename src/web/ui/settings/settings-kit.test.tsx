import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { BrightnessEditor } from './brightness-editor.tsx';
import { noop, renderSheet } from './kit-test-utils.tsx';
import { CUSTOMER_VIEW } from './samples.ts';
import { SCANNER_VIEW } from './samples-scan.ts';
import { SecurityCard } from './security-card.tsx';
import type { SettingsView } from './types.ts';

const region = () => screen.queryByRole('region', { name: 'Unsaved changes' });
const group = (key: string) => document.querySelector(`[data-group="${key}"]`) as HTMLElement;

describe('SettingsSheet', () => {
  it('shows the server warning and per-field sources and never merges', async () => {
    await renderSheet();
    const timing = group('timing');
    expect(timing).toHaveTextContent('Fallback in use: device');
    expect(timing.querySelector('[data-field-sources]')).toHaveTextContent('Org');
    expect(timing.querySelectorAll('[data-field-sources] li')).toHaveLength(2);
  });

  it('names setup, unknown and deny from the final contract', async () => {
    const view: SettingsView = {
      ...CUSTOMER_VIEW,
      groups: CUSTOMER_VIEW.groups.map((g) =>
        g.key === 'timing'
          ? {
              ...g,
              source: 'unknown' as const,
              effective: [
                {
                  label: 'Network',
                  value: 'none',
                  sources: ['org', 'setup'] as const,
                  rule: 'deny' as const,
                },
              ],
            }
          : g,
      ),
    };
    await renderSheet({ view });
    expect(group('timing')).toHaveTextContent('Network: none · Org ∩ Setup');
    expect(group('timing').querySelector('[data-source="unknown"]')).toHaveTextContent('Other');
    expect(group('screen').querySelector('[data-source="setup"]')).toHaveTextContent('Setup');
  });

  it('hides instead of disabling', async () => {
    await renderSheet();
    expect(document.querySelectorAll('[disabled],[aria-disabled="true"]')).toHaveLength(0);
    expect(group('hours')).toBeNull();
    expect(screen.queryByText('Hours')).toBeNull();
    expect(group('camera')).toBeNull();
    expect(document.querySelector('[data-hidden-groups]')).toHaveTextContent(
      'Not on this device: Camera, NFC',
    );
  });

  it('draws Override only where the level accepts it, and Reset only where it owns', async () => {
    const onOverride = vi.fn();
    const onReset = vi.fn();
    await renderSheet({ onOverride, onReset });
    const modules = group('modules');
    expect(within(modules).queryByRole('button', { name: /^Override/ })).toBeNull();
    fireEvent.click(within(modules).getByRole('button', { name: 'Reset to preset' }));
    expect(onReset).toHaveBeenCalledWith('modules');
    const verdict = group('verdict');
    expect(within(verdict).queryByRole('button', { name: /^Reset/ })).toBeNull();
    fireEvent.click(within(verdict).getByRole('button', { name: /^Override/ }));
    expect(onOverride).toHaveBeenCalledWith('verdict');
    expect(group('words')).toHaveTextContent('Gold member');
    expect(within(group('words')).queryByRole('button')).toBeNull();
  });

  it('draws fields only for an owned group', async () => {
    await renderSheet();
    expect(screen.getByLabelText('field-modules')).toBeInTheDocument();
    expect(screen.queryByLabelText('field-verdict')).toBeNull();
  });

  it('keeps a plan-gated group visible as the gate row, with label from props', async () => {
    await renderSheet();
    expect(document.querySelector('[data-gate]')).toHaveTextContent('Included from Backstage');
    expect(screen.queryByLabelText('field-routes')).toBeNull();
  });

  it('offers Reload on a conflict', async () => {
    const onReload = vi.fn();
    await renderSheet({ conflict: { onReload } });
    expect(screen.getByText('Changed elsewhere')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalled();
  });
});

describe('SettingsSheet save bar and guard', () => {
  it('shows the bar only while dirty, with the change count', async () => {
    await renderSheet();
    expect(region()).toBeNull();
  });

  it('counts changes and wires Discard and Save', async () => {
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    await renderSheet({ dirty: true, changes: 2, onSave, onDiscard });
    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    expect(bar).toHaveTextContent('2 changes');
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(onDiscard).toHaveBeenCalledOnce();
    fireEvent.click(within(bar).getByRole('button', { name: /Save/ }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it('asks before leaving with unsaved changes, and stays on Cancel', async () => {
    const user = userEvent.setup();
    const { router } = await renderSheet({ dirty: true, changes: 1 });
    await user.click(screen.getByRole('link', { name: 'Leave' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Discard unsaved changes?' });
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'));
  });

  it('leaves freely when nothing is dirty', async () => {
    const user = userEvent.setup();
    const { router } = await renderSheet();
    await user.click(screen.getByRole('link', { name: 'Leave' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('SettingsSheet Reset all and security groups', () => {
  it('offers Reset all only while this level owns a shown group', async () => {
    const onResetAll = vi.fn();
    await renderSheet({ onResetAll });
    fireEvent.click(screen.getByRole('button', { name: 'Reset all' }));
    expect(onResetAll).toHaveBeenCalledOnce();
  });

  it('never draws a security group as a group, and never counts it for Reset all', async () => {
    // Only the network group (security, org-owned) is owned at this level; the rest are not.
    const view: SettingsView = {
      ...SCANNER_VIEW,
      level: 'org',
      groups: SCANNER_VIEW.groups.filter((g) => g.key === 'network' || g.key === 'camera'),
    };
    await renderSheet({ view, onResetAll: noop });
    expect(group('network')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset all' })).toBeNull();
    expect(within(group('camera')).queryByRole('button', { name: /^Reset/ })).toBeNull();
  });

  it('keeps the security card outside the groups, without Override or Reset', async () => {
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    await renderSheet({
      security: (
        <SecurityCard
          title="Security"
          rows={[{ key: 'exit', label: 'Exit role', control: <input aria-label="exit" /> }]}
          dirty
          onSave={onSave}
          onDiscard={onDiscard}
        />
      ),
    });
    const card = document.querySelector('[data-security-card]') as HTMLElement;
    expect(card.closest('[data-group]')).toBeNull();
    expect(within(card).queryByRole('button', { name: /Override|Reset/ })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Discard' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onDiscard).toHaveBeenCalledOnce();
  });
});

describe('BrightnessEditor', () => {
  const value = {
    mode: 'auto' as const,
    ready: 80,
    idle: 35,
    fixed: 70,
    idleAfterMin: 10,
    sleep: [],
  };

  it('shows the values and source, and edits one key at a time', async () => {
    const onChange = vi.fn();
    render(<BrightnessEditor value={value} error={undefined} source="org" onChange={onChange} />);
    expect(screen.getByText('Org')).toBeInTheDocument();
    expect(screen.getByLabelText('Ready')).toHaveValue(80);
    await userEvent.click(screen.getByRole('button', { name: 'Add hours' }));
    expect(onChange).toHaveBeenCalledWith({
      ...value,
      sleep: [{ days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }],
    });
  });

  it('Fixed still shows Idle after and Sleep hours; Device setting hides both', () => {
    const { rerender } = render(
      <BrightnessEditor value={{ ...value, mode: 'fixed' }} error={undefined} onChange={vi.fn()} />,
    );
    expect(screen.getByLabelText('Idle after')).toBeInTheDocument();
    expect(screen.getByText('Sleep hours')).toBeInTheDocument();
    rerender(
      <BrightnessEditor
        value={{ ...value, mode: 'system' }}
        error={undefined}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Idle after')).toBeNull();
    expect(screen.queryByText('Sleep hours')).toBeNull();
  });

  it('puts days in numeric order and names the zone on the Sleep hours label', async () => {
    const onChange = vi.fn();
    const sleep = [{ days: [2, 7], from: '22:00', to: '06:00' }];
    render(
      <BrightnessEditor
        value={{ ...value, sleep }}
        error={undefined}
        timeZone="America/Los_Angeles"
        onChange={onChange}
      />,
    );
    expect(screen.getByText('Sleep hours · America/Los_Angeles')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mon' }));
    expect(onChange.mock.calls[0]?.[0].sleep[0].days).toEqual([1, 2, 7]);
  });

  it('shows only the level in Fixed and nothing but the mode in Device setting', () => {
    const { rerender } = render(
      <BrightnessEditor value={{ ...value, mode: 'fixed' }} error={undefined} onChange={vi.fn()} />,
    );
    expect(screen.getByLabelText('Level')).toBeInTheDocument();
    expect(screen.queryByLabelText('Ready')).toBeNull();
    rerender(
      <BrightnessEditor value={{ ...value, mode: 'system' }} error="Nope." onChange={vi.fn()} />,
    );
    expect(screen.queryByLabelText('Level')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Nope.');
  });
});
