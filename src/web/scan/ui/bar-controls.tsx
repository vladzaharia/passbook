import { Camera, CameraOff, Keyboard, Nfc, ScanBarcode } from 'lucide-react';
import { SCAN_BAR_COPY as C } from '../../../shared/copy/scan-input-bar.ts';
import type { BarControls as Controls } from './input-controls.ts';
import './bar-controls.css';

export interface BarControlsProps {
  controls: Controls;
  /** Android: the NFC reader is on. */
  nfcOn: boolean;
  /** iOS: the system sheet is open. The button stays tappable. */
  reading?: boolean;
  onCamera: () => void;
  onNfc: () => void;
  onType: () => void;
  onReader: () => void;
}

/**
 * The input bar's left side: round toggles that each switch their own input. A control that cannot
 * work is not rendered, so the group closes up with no gap and no disabled ghost.
 */
export function BarControls({
  controls,
  nfcOn,
  reading = false,
  onCamera,
  onNfc,
  onType,
  onReader,
}: BarControlsProps) {
  const { camera, nfc, type, reader } = controls;
  if (!camera && !nfc && !type && !reader) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset adds form semantics to a row of buttons
    <div className="scan-bar-controls" role="group" aria-label={C.group} data-testid="bar-controls">
      {camera ? (
        <button
          type="button"
          className="scan-bar-btn"
          aria-label={C.camera[camera]}
          aria-pressed={camera === 'on'}
          data-state={camera}
          data-testid="bar-camera"
          onClick={onCamera}
        >
          {camera === 'on' ? <Camera aria-hidden size={22} /> : <CameraOff aria-hidden size={22} />}
          {camera === 'unavailable' ? <i className="scan-bar-flag" aria-hidden /> : null}
        </button>
      ) : null}
      {nfc === 'toggle' ? (
        <button
          type="button"
          className="scan-bar-btn"
          aria-label={nfcOn ? C.nfc.on : C.nfc.off}
          aria-pressed={nfcOn}
          data-state={nfcOn ? 'on' : 'off'}
          data-testid="bar-nfc"
          onClick={onNfc}
        >
          <Nfc aria-hidden size={22} />
        </button>
      ) : null}
      {nfc === 'write' ? (
        <button
          type="button"
          className="scan-bar-btn"
          aria-label={C.nfc.write}
          data-state="on"
          data-testid="bar-nfc"
          onClick={onNfc}
        >
          <Nfc aria-hidden size={22} />
        </button>
      ) : null}
      {nfc === 'read' ? (
        <button
          type="button"
          className="scan-bar-btn"
          aria-label={C.nfc.read}
          data-state={reading ? 'on' : 'off'}
          data-testid="bar-nfc"
          onClick={onNfc}
        >
          <Nfc aria-hidden size={22} />
        </button>
      ) : null}
      {type ? (
        <button
          type="button"
          className="scan-bar-btn"
          aria-label={C.type}
          data-testid="bar-type"
          onClick={onType}
        >
          <Keyboard aria-hidden size={22} />
        </button>
      ) : null}
      {reader ? (
        <button
          type="button"
          className="scan-bar-btn scan-bar-reader"
          aria-label={C.reader}
          data-testid="reader-chip"
          aria-haspopup="dialog"
          onClick={onReader}
        >
          <ScanBarcode aria-hidden size={22} />
          <i className="scan-bar-dot" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
