import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { ArrangementGallery } from './arrangement-gallery.tsx';
import { ARRANGEMENTS, PRESET_OUTCOMES, presetCards } from './fixtures.ts';
import { noop } from './kit-test-utils.tsx';
import { PresetGallery } from './preset-gallery.tsx';
import { PreviewFrame } from './preview-frame.tsx';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const cards = presetCards((id, outcome) => <span>{`${id}:${outcome}`}</span>);
const radios = () => within(screen.getByRole('radiogroup', { name: 'Look' })).getAllByRole('radio');
const gallery = (props: Partial<Parameters<typeof PresetGallery>[0]> = {}) =>
  render(
    <PresetGallery
      label="Look"
      presets={cards}
      onApply={noop}
      outcomes={PRESET_OUTCOMES}
      {...props}
    />,
  );

describe('PresetGallery', () => {
  it('is a radiogroup of nine and drops security groups from the diff', () => {
    const onApply = vi.fn();
    const withSecurity = cards.map((c, i) =>
      i === 1
        ? {
            ...c,
            replaces: [
              ...c.replaces,
              { key: 'exit', label: 'Exit', security: 'role_max' as const },
            ],
          }
        : c,
    );
    gallery({ presets: withSecurity, onApply });
    expect(radios()).toHaveLength(9);
    fireEvent.click(radios()[1] as HTMLElement);
    const diff = screen.getByRole('group', { name: /^Apply/ });
    expect(diff).toHaveTextContent('Replaces:');
    expect(diff).not.toHaveTextContent('Exit');
    fireEvent.click(within(diff).getByRole('button', { name: /^Apply/ }));
    expect(onApply).toHaveBeenCalledWith(withSecurity[1]?.id);
    expect(screen.queryByRole('group', { name: /^Apply/ })).toBeNull();
  });

  it('names each card by its label, not by its preview', () => {
    gallery();
    for (const [i, card] of cards.entries()) {
      expect(radios()[i]).toHaveAccessibleName(card.label);
    }
  });

  it('shows every card in the chosen verdict state', () => {
    gallery();
    expect(screen.getByText('validator:ok')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Refused' }));
    expect(screen.getAllByText(/:refused$/)).toHaveLength(9);
  });

  it('moves focus with arrows without picking, and picks with Space or Enter', () => {
    gallery();
    radios()[0]?.focus();
    fireEvent.keyDown(radios()[0] as HTMLElement, { key: 'ArrowRight' });
    expect(radios()[1]).toHaveFocus();
    expect(screen.queryByRole('group', { name: /^Apply/ })).toBeNull();
    fireEvent.keyDown(radios()[1] as HTMLElement, { key: ' ' });
    expect(screen.getByRole('group', { name: /^Apply/ })).toBeInTheDocument();
    fireEvent.keyDown(radios()[1] as HTMLElement, { key: 'ArrowLeft' });
    expect(radios()[0]).toHaveFocus();
  });

  it('keeps the diff in the header row, so picking moves nothing', () => {
    gallery();
    expect(document.querySelector('[data-diff-slot]')).toHaveClass('min-h-11');
    fireEvent.click(radios()[2] as HTMLElement);
    expect(document.querySelector('[data-diff-slot]')).toHaveClass('min-h-11');
  });

  it('offers Apply again for the preset in use once it is edited, not before', () => {
    const current = { id: cards[0]?.id ?? '', edited: false };
    const { rerender } = gallery({ current });
    fireEvent.click(radios()[0] as HTMLElement);
    expect(screen.queryByRole('group', { name: /^Apply/ })).toBeNull();
    rerender(
      <PresetGallery
        label="Look"
        presets={cards}
        onApply={noop}
        outcomes={PRESET_OUTCOMES}
        current={{ ...current, edited: true }}
      />,
    );
    expect(screen.getByRole('group', { name: /^Apply/ })).toBeInTheDocument();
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
    const items = within(screen.getByRole('radiogroup', { name: 'Arrangement' })).getAllByRole(
      'radio',
    );
    expect(items).toHaveLength(ARRANGEMENTS.length);
    fireEvent.click(items[2] as HTMLElement);
    expect(onValueChange).toHaveBeenCalledWith(ARRANGEMENTS[2]?.id);
  });
});

function frame(playKey?: string, extra: Partial<Parameters<typeof PreviewFrame>[0]> = {}) {
  return (
    <PreviewFrame
      title="As guests see it"
      tabs={[{ value: 'in', label: 'In' }]}
      tab="in"
      onTab={noop}
      theme="dark"
      onTheme={noop}
      playKey={playKey}
      {...extra}
    >
      {(step) => <span data-testid="face">{step}</span>}
    </PreviewFrame>
  );
}

const allowMotion = () =>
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
    allowMotion();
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

  it('does not replay on mount under StrictMode', () => {
    vi.useFakeTimers();
    allowMotion();
    render(<StrictMode>{frame('a')}</StrictMode>);
    expect(screen.getByTestId('face')).toHaveTextContent('verdict');
  });

  it('hides the step bar and never plays when steps are off', () => {
    vi.useFakeTimers();
    allowMotion();
    const { rerender } = render(frame('a', { steps: false }));
    expect(screen.queryByRole('radio', { name: 'Idle' })).toBeNull();
    rerender(frame('b', { steps: false }));
    expect(screen.getByTestId('face')).toHaveTextContent('verdict');
  });

  it('previews the real theme on the pane', () => {
    const { rerender } = render(frame());
    expect(document.querySelector('[data-theme="dark"]')).toBeInTheDocument();
    rerender(frame(undefined, { theme: 'light' }));
    expect(document.querySelector('[data-theme="light"]')).toBeInTheDocument();
  });
});
