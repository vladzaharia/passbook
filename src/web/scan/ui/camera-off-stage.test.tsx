import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CameraOffStage } from './camera-off-stage.tsx';
import type { BarControls, CameraControl } from './input-controls.ts';

const controls = (over: Partial<BarControls> = {}): BarControls => ({
  camera: 'off' as CameraControl,
  nfc: 'toggle',
  type: true,
  reader: true,
  ...over,
});

describe('the camera-off stage', () => {
  it('off: says so and turns the camera on', async () => {
    const onAction = vi.fn();
    render(<CameraOffStage status="disabled" controls={controls()} nfcOn onAction={onAction} />);
    expect(screen.getByText('Camera off')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Camera on' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('denied: Camera blocked, Allow camera', () => {
    render(
      <CameraOffStage
        status="blocked"
        controls={controls({ camera: 'unavailable' })}
        nfcOn
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText('Camera blocked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow camera' })).toBeInTheDocument();
  });

  it('busy: another app is using the camera, Retry', () => {
    render(
      <CameraOffStage
        status="unavailable"
        controls={controls({ camera: 'unavailable' })}
        nfcOn
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText('Another app is using the camera')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('none: no camera on the device, scan with the reader, no button', () => {
    render(<CameraOffStage status="off" controls={controls({ camera: null })} nfcOn />);
    expect(screen.getByText('Scan with the reader')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('lists the inputs that still read, and NFC tap to read on an iPhone', () => {
    const { rerender } = render(<CameraOffStage status="disabled" controls={controls()} nfcOn />);
    expect(screen.getByTestId('stage-inputs').textContent).toBe('ReaderNFCType');
    rerender(<CameraOffStage status="disabled" controls={controls({ nfc: 'read' })} nfcOn />);
    expect(screen.getByTestId('stage-inputs').textContent).toBe('ReaderNFC (tap to read)Type');
    rerender(
      <CameraOffStage
        status="disabled"
        controls={controls({ reader: false, nfc: 'toggle', type: false })}
        nfcOn={false}
      />,
    );
    expect(screen.queryByTestId('stage-inputs')).toBeNull();
  });

  it('shows the recent card and goes inert under a result', () => {
    render(
      <CameraOffStage
        status="disabled"
        controls={controls()}
        nfcOn
        recent={{ title: 'Maya Okafor', meta: '6:41 PM' }}
        hidden
      />,
    );
    expect(screen.getByTestId('stage-recent').textContent).toContain('Maya Okafor');
    expect(screen.getByTestId('camera-off-stage')).toHaveAttribute('aria-hidden', 'true');
  });

  it('write: no camera offer, a write title and a write-aware NFC label', () => {
    render(
      <CameraOffStage
        status="disabled"
        controls={controls({ camera: null, nfc: 'write', type: false, reader: false })}
        nfcOn
        onAction={vi.fn()}
        recent={{ title: 'Anna Park', meta: '7:44 PM' }}
      />,
    );
    expect(screen.getByText('Writing a tag')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Camera on' })).toBeNull();
    expect(screen.getByTestId('stage-inputs').textContent).toBe('NFC (hold the tag to write)');
    expect(screen.queryByTestId('stage-recent')).toBeNull();
  });
});
