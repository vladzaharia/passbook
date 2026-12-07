import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { ArrangementGallery } from './arrangement-gallery.tsx';
import {
  ARRANGEMENTS,
  CUSTOMER_VIEW,
  GROUP_TITLES,
  PRESET_OUTCOMES,
  presetCards,
} from './fixtures.ts';
import { PresetGallery } from './preset-gallery.tsx';
import { PreviewFrame } from './preview-frame.tsx';
import { SecurityCard } from './security-card.tsx';
import { SettingsSheet, type SettingsSheetProps } from './settings-sheet.tsx';

const noop = () => {};

function sheet(over: Partial<SettingsSheetProps> = {}) {
  const props: SettingsSheetProps = {
    view: CUSTOMER_VIEW,
    header: <h1>Front counter</h1>,
    titles: GROUP_TITLES,
    renderGroup: (key) => <input aria-label={`field-${key}`} />,
    summary: (key) => `inherited-${key}`,
    gate: () => ({ label: 'Included from Backstage', actionLabel: 'Upgrade' }),
    onOverride: noop,
    onReset: noop,
    dirty: false,
    onSave: noop,
    onDiscard: noop,
    ...over,
  };
  return render(<SettingsSheet {...props} />);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SettingsSheet', () => {
  it('shows the server effective line verbatim and never merges', () => {
    sheet();
    const timing = document.querySelector('[data-group="timing"]');
    expect(timing).toHaveTextContent('Idle after: 45 s · Org');
    expect(timing).toHaveTextContent('Fallback in use');
    expect(timing?.querySelectorAll('[data-field-sources] li')).toHaveLength(2);
  });

  it('names setup, unknown and deny from the final contract', () => {
    const view = {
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
    sheet({ view });
    const timing = document.querySelector('[data-group="timing"]');
    expect(timing).toHaveTextContent('Network: none · Org ∩ Setup');
    expect(timing?.querySelector('[data-source="unknown"]')).toHaveTextContent('Other');
    expect(document.querySelector('[data-group="screen"] [data-source="setup"]')).toHaveTextContent(
      'Setup',
    );
  });

  it('hides instead of disabling', () => {
    sheet();
    expect(document.querySelectorAll('[disabled],[aria-disabled="true"]')).toHaveLength(0);
    expect(document.querySelector('[data-group="hours"]')).toBeNull();
    expect(screen.queryByText('Hours')).toBeNull();
    expect(document.querySelector('[data-group="camera"]')).toBeNull();
    expect(document.querySelector('[data-hidden-groups]')).toHaveTextContent(
      'Not on this device: Camera, NFC',
    );
  });

  it('draws Override only where the level accepts it, and Reset only where it owns', () => {
    const onOverride = vi.fn();
    const onReset = vi.fn();
    sheet({ onOverride, onReset });
    const modules = document.querySelector('[data-group="modules"]') as HTMLElement;
    expect(within(modules).queryByRole('button', { name: /^Override/ })).toBeNull();
    fireEvent.click(within(modules).getByRole('button', { name: 'Reset to preset' }));
    expect(onReset).toHaveBeenCalledWith('modules');
    const verdict = document.querySelector('[data-group="verdict"]') as HTMLElement;
    expect(within(verdict).queryByRole('button', { name: /^Reset/ })).toBeNull();
    fireEvent.click(within(verdict).getByRole('button', { name: /^Override/ }));
    expect(onOverride).toHaveBeenCalledWith('verdict');
    const words = document.querySelector('[data-group="words"]') as HTMLElement;
    expect(words).toHaveTextContent('Gold member');
    expect(within(words).queryByRole('button')).toBeNull();
  });

  it('draws fields only for an owned group', () => {
    sheet();
    expect(screen.getByLabelText('field-modules')).toBeInTheDocument();
    expect(screen.queryByLabelText('field-verdict')).toBeNull();
  });

  it('keeps a plan-gated group visible as the gate row, with label from props', () => {
    sheet();
    const gate = document.querySelector('[data-gate]') as HTMLElement;
    expect(gate).toHaveTextContent('Included from Backstage');
    expect(screen.queryByLabelText('field-routes')).toBeNull();
  });

  it('shows the SaveBar only while dirty, with the change count', () => {
    const { rerender } = sheet();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    rerender(
      <SettingsSheet
        {...({
          view: CUSTOMER_VIEW,
          header: null,
          titles: GROUP_TITLES,
          renderGroup: () => null,
          summary: () => null,
          gate: () => ({ label: 'x' }),
          onOverride: noop,
          onReset: noop,
          dirty: true,
          changes: 2,
          onSave: noop,
          onDiscard: noop,
        } satisfies SettingsSheetProps)}
      />,
    );
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toHaveTextContent('2 changes');
  });

  it('offers Reload on a conflict', () => {
    const onReload = vi.fn();
    sheet({ conflict: { onReload } });
    expect(screen.getByText('Changed elsewhere')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalled();
  });

  it('keeps the security card outside the groups', () => {
    sheet({
      security: (
        <SecurityCard
          title="Security"
          rows={[{ key: 'exit', label: 'Exit role', control: <input aria-label="exit" /> }]}
          dirty
          onSave={noop}
          onDiscard={noop}
        />
      ),
    });
    const card = document.querySelector('[data-security-card]') as HTMLElement;
    expect(card.closest('[data-group]')).toBeNull();
    expect(within(card).getByRole('button', { name: /Save/ })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Override|Reset/ })).toBeNull();
  });
});

describe('PresetGallery', () => {
  const cards = presetCards((id, outcome) => <span>{`${id}:${outcome}`}</span>);
  it('is a radiogroup of nine and shows the diff without security groups', () => {
    const onApply = vi.fn();
    const withSecurity = cards.map((c, i) =>
      i === 1
        ? { ...c, replaces: [...c.replaces, { key: 'exit', label: 'Exit', security: true }] }
        : c,
    );
    render(
      <PresetGallery
        label="Look"
        presets={withSecurity}
        onApply={onApply}
        outcomes={PRESET_OUTCOMES}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Look' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(9);
    fireEvent.click(radios[1] as HTMLElement);
    const diff = screen.getByRole('group', { name: /^Apply/ });
    expect(diff).toHaveTextContent('Replaces:');
    expect(diff).not.toHaveTextContent('Exit');
    fireEvent.click(within(diff).getByRole('button', { name: /^Apply/ }));
    expect(onApply).toHaveBeenCalledWith(withSecurity[1]?.id);
    expect(screen.queryByRole('group', { name: /^Apply/ })).toBeNull();
  });

  it('shows every card in the chosen verdict state', () => {
    render(
      <PresetGallery label="Look" presets={cards} onApply={noop} outcomes={PRESET_OUTCOMES} />,
    );
    expect(screen.getByText('validator:ok')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Refused' }));
    expect(screen.getAllByText(/:refused$/)).toHaveLength(9);
    expect(screen.queryByText('validator:ok')).toBeNull();
  });

  it('moves with arrow keys', () => {
    render(
      <PresetGallery label="Look" presets={cards} onApply={noop} outcomes={PRESET_OUTCOMES} />,
    );
    const radios = within(screen.getByRole('radiogroup', { name: 'Look' })).getAllByRole('radio');
    radios[0]?.focus();
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'ArrowRight' });
    expect(radios[1]).toHaveFocus();
  });
});

describe('ArrangementGallery', () => {
  it('is a radiogroup with one radio per arrangement', () => {
    const onValueChange = vi.fn();
    render(
      <ArrangementGallery
        label="Arrangement"
        arrangements={ARRANGEMENTS}
        value="split"
        onValueChange={onValueChange}
      />,
    );
    const radios = within(screen.getByRole('radiogroup', { name: 'Arrangement' })).getAllByRole(
      'radio',
    );
    expect(radios).toHaveLength(ARRANGEMENTS.length);
    fireEvent.click(radios[2] as HTMLElement);
    expect(onValueChange).toHaveBeenCalledWith(ARRANGEMENTS[2]?.id);
  });
});

function frame(playKey?: string) {
  return (
    <PreviewFrame
      title="As guests see it"
      tabs={[{ value: 'in', label: 'In' }]}
      tab="in"
      onTab={noop}
      theme="dark"
      onTheme={noop}
      playKey={playKey}
    >
      {(step) => <span data-testid="face">{step}</span>}
    </PreviewFrame>
  );
}

describe('PreviewFrame', () => {
  it('under reduced motion shows the verdict still and moves only by the step buttons', () => {
    vi.useFakeTimers();
    const { rerender } = render(frame('a'));
    rerender(frame('b'));
    expect(screen.getByTestId('face')).toHaveTextContent('verdict');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('face')).toHaveTextContent('verdict');
    fireEvent.click(screen.getByRole('radio', { name: 'Idle' }));
    expect(screen.getByTestId('face')).toHaveTextContent('idle');
  });

  it('plays idle, scan, verdict when motion is allowed', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      onchange: null,
      dispatchEvent: () => false,
    }));
    const { rerender } = render(frame('a'));
    rerender(frame('b'));
    expect(screen.getByTestId('face')).toHaveTextContent('idle');
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByTestId('face')).toHaveTextContent('scan');
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByTestId('face')).toHaveTextContent('verdict');
  });
});
