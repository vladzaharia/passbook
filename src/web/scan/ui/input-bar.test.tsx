import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BarControls } from './bar-controls.tsx';
import { CameraLayer } from './camera-layer.tsx';
import { type BarFacts, barControlsOf, nfcEnabled, waysOf } from './input-controls.ts';

const facts = (over: Partial<BarFacts> = {}): BarFacts => ({
  hasCamera: true,
  camera: 'live',
  nfc: { plan: true, enabled: true, device: 'continuous' },
  reader: { paired: true, plan: true },
  type: true,
  ...over,
});

function bar(over: Partial<BarFacts> = {}, on: Partial<Record<string, () => void>> = {}) {
  const handlers = {
    onCamera: vi.fn(),
    onNfc: vi.fn(),
    onType: vi.fn(),
    onReader: vi.fn(),
    ...on,
  };
  render(<BarControls controls={barControlsOf(facts(over))} nfcOn {...handlers} />);
  return handlers;
}

describe('the input bar controls show only when they work', () => {
  it('shows all four with everything allowed', () => {
    bar();
    for (const id of ['bar-camera', 'bar-nfc', 'bar-type', 'reader-chip'])
      expect(screen.getByTestId(id)).toBeInTheDocument();
  });

  it('hides NFC when the plan lacks it, it is off for the event, or the device has none', () => {
    for (const nfc of [
      { plan: false, enabled: true, device: 'continuous' as const },
      { plan: true, enabled: false, device: 'continuous' as const },
      { plan: true, enabled: true, device: null },
    ]) {
      const { unmount } = render(
        <BarControls
          controls={barControlsOf(facts({ nfc }))}
          nfcOn
          onCamera={vi.fn()}
          onNfc={vi.fn()}
          onType={vi.fn()}
          onReader={vi.fn()}
        />,
      );
      expect(screen.queryByTestId('bar-nfc')).toBeNull();
      unmount();
    }
  });

  it('hides the reader chip with no reader paired or no plan', () => {
    bar({ reader: { paired: false, plan: true } });
    expect(screen.queryByTestId('reader-chip')).toBeNull();
  });

  it('hides the reader chip when the plan does not allow it', () => {
    bar({ reader: { paired: true, plan: false } });
    expect(screen.queryByTestId('reader-chip')).toBeNull();
  });

  it('hides Type when manual entry is not allowed', () => {
    bar({ type: false });
    expect(screen.queryByTestId('bar-type')).toBeNull();
  });

  it('a device with no camera has no camera control, and nothing else leaves a gap', () => {
    bar({ hasCamera: false, nfc: { plan: false, enabled: false, device: null } });
    expect(screen.queryByTestId('bar-camera')).toBeNull();
    expect(screen.getByTestId('bar-controls').children).toHaveLength(2);
  });

  it('an Operator desk with no camera, reader or NFC shows only the typed field: no stage, no reticle, no chip', () => {
    const controls = barControlsOf(
      facts({
        hasCamera: false,
        camera: 'off',
        nfc: { plan: true, enabled: true, device: null },
        reader: { paired: false, plan: true },
      }),
    );
    render(
      <>
        <BarControls
          controls={controls}
          nfcOn
          onCamera={vi.fn()}
          onNfc={vi.fn()}
          onType={vi.fn()}
          onReader={vi.fn()}
        />
        <CameraLayer
          videoRef={{ current: null }}
          status="off"
          checking={false}
          result={false}
          stage={{ controls, nfcOn: true, desk: true }}
        />
      </>,
    );
    expect(screen.getByTestId('bar-controls').children).toHaveLength(1);
    expect(screen.getByTestId('bar-type')).toBeTruthy();
    expect(screen.queryByTestId('camera-off-stage')).toBeNull();
    expect(document.querySelector('.scan-reticle')).toBeNull();
    expect(screen.queryByTestId('reader-chip')).toBeNull();
  });

  it('waysOf reports the visible inputs, with no React involved', () => {
    expect(waysOf(facts())).toEqual({
      camera: true,
      nfc: true,
      reader: true,
      typed: true,
      linked: false,
    });
    expect(
      waysOf(
        facts({
          hasCamera: false,
          nfc: { plan: false, enabled: true, device: 'continuous' },
          reader: { paired: true, plan: false },
          linked: true,
        }),
      ),
    ).toEqual({ camera: false, nfc: false, reader: false, typed: true, linked: true });
  });

  it('renders nothing when no control works', () => {
    bar({
      hasCamera: false,
      nfc: { plan: false, enabled: false, device: null },
      reader: { paired: false, plan: true },
      type: false,
    });
    expect(screen.queryByTestId('bar-controls')).toBeNull();
  });

  it('labels the camera by state, with a flag when it cannot open', () => {
    const { unmount } = render(
      <BarControls
        controls={barControlsOf(facts({ camera: 'blocked' }))}
        nfcOn
        onCamera={vi.fn()}
        onNfc={vi.fn()}
        onType={vi.fn()}
        onReader={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Camera, unavailable' })).toBeInTheDocument();
    unmount();
    bar({ camera: 'disabled' });
    expect(screen.getByRole('button', { name: 'Camera, off' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('Android NFC is a toggle; iPhone NFC is a read button', async () => {
    const user = userEvent.setup();
    const a = bar();
    expect(screen.getByRole('button', { name: 'NFC reader, on' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByTestId('bar-nfc'));
    expect(a.onNfc).toHaveBeenCalledTimes(1);
  });

  it('an iPhone has Read NFC tag with no pressed state', () => {
    bar({ nfc: { plan: true, enabled: true, device: 'sheet' } });
    expect(screen.getByRole('button', { name: 'Read NFC tag' })).not.toHaveAttribute(
      'aria-pressed',
    );
  });

  it('each control calls its own handler', async () => {
    const user = userEvent.setup();
    const h = bar();
    await user.click(screen.getByTestId('bar-camera'));
    await user.click(screen.getByTestId('bar-type'));
    await user.click(screen.getByTestId('reader-chip'));
    expect(h.onCamera).toHaveBeenCalledTimes(1);
    expect(h.onType).toHaveBeenCalledTimes(1);
    expect(h.onReader).toHaveBeenCalledTimes(1);
  });

  it('NFC is enabled by a reader setting or a tags setting', () => {
    const scanner = (settings: object) => ({ scanner: { settings } }) as never;
    expect(nfcEnabled(scanner({ reader: 'nfc' }))).toBe(true);
    expect(nfcEnabled(scanner({ tags: { assign: 'desk' } }))).toBe(true);
    expect(nfcEnabled(scanner({ reader: 'camera' }))).toBe(false);
  });
});
