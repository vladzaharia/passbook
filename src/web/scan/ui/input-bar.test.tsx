import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BarControls } from './bar-controls.tsx';
import { CameraLayer } from './camera-layer.tsx';
import { autoOpensTag, barControlsOf, barFactsOf, nfcEnabled, waysOf } from './input-controls.ts';

type Device = Parameters<typeof barFactsOf>[1];
const live: Device = { hasCamera: true, camera: 'live', readerPaired: true, nfc: 'continuous' };

/** A session as the device receives it: the scanner's settings decide NFC and manual entry. */
const sessionOf = (settings: object = { reader: 'nfc' }) => ({ scanner: { settings } }) as never;
const factsOf = (settings?: object, device: Partial<Device> = {}) =>
  barFactsOf(sessionOf(settings), { ...live, ...device });
const controlsOf = (settings?: object, device: Partial<Device> = {}) =>
  barControlsOf(factsOf(settings, device));

const handlersOf = (on: Partial<Record<string, () => void>> = {}) => ({
  onCamera: vi.fn(),
  onNfc: vi.fn(),
  onType: vi.fn(),
  onReader: vi.fn(),
  ...on,
});

function bar(settings?: object, device: Partial<Device> = {}) {
  const handlers = handlersOf();
  render(<BarControls controls={controlsOf(settings, device)} nfcOn {...handlers} />);
  return handlers;
}

describe('the input bar controls show only when they work', () => {
  it('shows all four with everything allowed', () => {
    bar();
    for (const id of ['bar-camera', 'bar-nfc', 'bar-type', 'reader-chip'])
      expect(screen.getByTestId(id)).toBeInTheDocument();
  });

  it('hides NFC when it is off for the event or scanner, or the device has none', () => {
    for (const [settings, device] of [
      [{ reader: 'barcode' }, { nfc: 'continuous' as const }],
      [{ reader: 'nfc' }, { nfc: null }],
    ] as const) {
      const { unmount } = render(
        <BarControls controls={controlsOf(settings, device)} nfcOn {...handlersOf()} />,
      );
      expect(screen.queryByTestId('bar-nfc')).toBeNull();
      unmount();
    }
  });

  it('hides the reader chip with no reader paired', () => {
    bar(undefined, { readerPaired: false });
    expect(screen.queryByTestId('reader-chip')).toBeNull();
  });

  it('hides Type when the scanner turns manual entry off', () => {
    bar({ reader: 'nfc', lookup: false });
    expect(screen.queryByTestId('bar-type')).toBeNull();
  });

  it('a device with no camera has no camera control, and nothing else leaves a gap', () => {
    bar({ reader: 'barcode' }, { hasCamera: false, nfc: null });
    expect(screen.queryByTestId('bar-camera')).toBeNull();
    expect(screen.getByTestId('bar-controls').children).toHaveLength(2);
  });

  it('an Operator desk with no camera, reader or NFC shows only the typed field: no stage, no reticle, no chip', () => {
    const controls = controlsOf(undefined, {
      hasCamera: false,
      camera: 'off',
      nfc: null,
      readerPaired: false,
    });
    render(
      <>
        <BarControls controls={controls} nfcOn {...handlersOf()} />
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
    expect(waysOf(factsOf())).toEqual({
      ways: ['nfc', 'camera', 'typed'],
      linked: false,
    });
    expect(
      waysOf({
        ...factsOf({ reader: 'barcode' }, { hasCamera: false, readerPaired: false }),
        linked: true,
      }),
    ).toEqual({ ways: ['typed'], linked: true });
  });

  it('counts a paired external reader as nfc, never as reader', () => {
    const facts = factsOf({ reader: 'nfc' }, { hasCamera: false, nfc: null, readerPaired: true });
    expect(waysOf({ ...facts, type: false }).ways).toEqual(['nfc']);
  });

  it('renders nothing when no control works', () => {
    bar({ reader: 'barcode', lookup: false }, { hasCamera: false, nfc: null, readerPaired: false });
    expect(screen.queryByTestId('bar-controls')).toBeNull();
  });

  it('labels the camera by state, with a flag when it cannot open', () => {
    const { unmount } = render(
      <BarControls
        controls={controlsOf(undefined, { camera: 'blocked' })}
        nfcOn
        {...handlersOf()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Camera, unavailable' })).toBeInTheDocument();
    unmount();
    bar(undefined, { camera: 'disabled' });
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
    bar(undefined, { nfc: 'sheet' });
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

  it('a tag write offers no camera, typing or reader, and labels NFC as writing', () => {
    const facts = { ...factsOf({ reader: 'nfc' }, {}), writing: true };
    const c = barControlsOf(facts);
    expect(c).toEqual({ camera: null, nfc: 'write', type: false, reader: false });
    render(<BarControls controls={c} nfcOn {...handlersOf()} />);
    expect(screen.queryByTestId('bar-camera')).toBeNull();
    expect(screen.getByRole('button', { name: 'Writing NFC tag' })).toBeInTheDocument();
  });

  it('NFC is enabled by a reader setting or a tags setting', () => {
    expect(nfcEnabled(sessionOf({ reader: 'nfc' }))).toBe(true);
    expect(nfcEnabled(sessionOf({ tags: { assign: 'desk' } }))).toBe(true);
    expect(nfcEnabled(sessionOf({ reader: 'camera' }))).toBe(false);
  });

  describe('a device that reads NFC itself', () => {
    const withInputs = (settings: object, inputs?: object) =>
      ({ scanner: { settings }, inputs }) as never;
    const controls = (settings: object, nfc: Device['nfc'], inputs?: object) =>
      barControlsOf(barFactsOf(withInputs(settings, inputs), { ...live, nfc }));

    it('shows the control when the reader is none', () => {
      expect(controls({ reader: 'none' }, 'sheet').nfc).toBe('read');
      expect(controls({ reader: 'none' }, 'continuous').nfc).toBe('toggle');
      expect(nfcEnabled(withInputs({ reader: 'none' }), 'sheet')).toBe(true);
    });

    it('leaves a barcode reader as it was', () => {
      expect(controls({ reader: 'barcode' }, 'sheet').nfc).toBeNull();
      expect(nfcEnabled(withInputs({ reader: 'barcode' }), 'sheet')).toBe(false);
    });

    it('is off when the plan turns NFC off', () => {
      expect(controls({ reader: 'none' }, 'sheet', { nfc: false }).nfc).toBeNull();
      expect(controls({ reader: 'nfc' }, 'sheet', { nfc: false }).nfc).toBeNull();
      expect(nfcEnabled(withInputs({ reader: 'nfc' }, { nfc: false }), 'sheet')).toBe(false);
      expect(nfcEnabled(withInputs({ reader: 'none', tags: {} }, { nfc: false }), 'sheet')).toBe(
        false,
      );
    });

    it('shows with reader nfc as before, and not without device NFC', () => {
      expect(controls({ reader: 'nfc' }, 'sheet').nfc).toBe('read');
      expect(controls({ reader: 'none' }, null).nfc).toBeNull();
      expect(nfcEnabled(withInputs({ reader: 'none' }))).toBe(false);
    });
  });

  it('an iPhone opens its sheet for a staff badge read whatever the event NFC setting says', () => {
    const off = factsOf({ reader: 'barcode' }, { nfc: 'sheet' });
    expect(off.nfc.enabled).toBe(false);
    expect(autoOpensTag(off.nfc.device, true)).toBe(true);
    expect(autoOpensTag(off.nfc.device, false)).toBe(false);
    expect(autoOpensTag('continuous', true)).toBe(false);
    expect(autoOpensTag(null, true)).toBe(false);
  });

  describe('the plan hides inputs through session.inputs', () => {
    const planned = (inputs?: object, device: Partial<Device> = {}) => ({
      session: { scanner: { settings: { reader: 'nfc' } }, inputs } as never,
      device: { ...live, ...device },
    });
    const shown = (inputs?: object, device: Partial<Device> = {}) => {
      const p = planned(inputs, device);
      const facts = barFactsOf(p.session, p.device);
      render(<BarControls controls={barControlsOf(facts)} nfcOn {...handlersOf()} />);
      return facts;
    };
    const present = (id: string) => screen.queryByTestId(id) !== null;

    it('inputs absent keeps every control', () => {
      shown(undefined);
      expect(['bar-nfc', 'reader-chip'].every(present)).toBe(true);
    });

    it('nfc false removes the NFC control, not disables it', () => {
      shown({ nfc: false });
      expect(screen.queryByTestId('bar-nfc')).toBeNull();
      expect(present('reader-chip')).toBe(true);
    });

    it('externalReaders false removes the reader chip', () => {
      shown({ externalReaders: false });
      expect(screen.queryByTestId('reader-chip')).toBeNull();
      expect(present('bar-nfc')).toBe(true);
    });

    it('both false remove both and keep camera and type', () => {
      shown({ nfc: false, externalReaders: false });
      expect(screen.queryByTestId('bar-nfc')).toBeNull();
      expect(screen.queryByTestId('reader-chip')).toBeNull();
      expect(present('bar-camera')).toBe(true);
      expect(present('bar-type')).toBe(true);
    });

    it('nfc false stops the iPhone sheet from opening for a staff badge', () => {
      const p = planned({ nfc: false }, { nfc: 'sheet' });
      expect(autoOpensTag(barFactsOf(p.session, p.device).nfc.device, true)).toBe(false);
      const q = planned({}, { nfc: 'sheet' });
      expect(autoOpensTag(barFactsOf(q.session, q.device).nfc.device, true)).toBe(true);
    });

    it('an Operator with no inputs shows no bar chrome beyond typing', () => {
      shown(
        { nfc: false, externalReaders: false },
        { hasCamera: false, camera: 'off', nfc: null, readerPaired: false },
      );
      expect(screen.getByTestId('bar-controls').children).toHaveLength(1);
      expect(present('bar-type')).toBe(true);
      for (const id of ['bar-camera', 'bar-nfc', 'reader-chip'])
        expect(screen.queryByTestId(id)).toBeNull();
    });
  });
});
