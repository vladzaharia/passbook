import { Camera, CameraOff, Keyboard, Thermometer } from 'lucide-react';
import './thermal-card.css';

/** `cooled`: the phone is fine again, but the camera stays off until staff turn it on. */
export type ThermalLevel = 'slow' | 'off' | 'cooled';

const COPY = {
  slow: { title: 'Camera slowed', line: 'Phone is hot' },
  off: { title: 'Camera off', line: 'Phone is too hot' },
  cooled: { title: 'Camera off', line: 'Phone has cooled' },
} as const;

/**
 * The phone is running hot. At `slow` the camera scans less often and the card offers to switch it off;
 * at `off` the camera is stopped. Reader, NFC and typed codes stay live at both levels.
 */
export function ThermalCard({
  level,
  onCameraOff,
  onCameraOn,
  onType,
}: {
  level: ThermalLevel;
  onCameraOff?: (() => void) | undefined;
  /** Set while the camera is off for heat: the card offers to turn it back on. */
  onCameraOn?: (() => void) | undefined;
  onType?: (() => void) | undefined;
}) {
  const copy = COPY[level];
  return (
    <section className="scan-thermal" data-level={level} data-testid="scan-thermal">
      <Thermometer aria-hidden className="scan-thermal-icon" size={20} />
      <h2>{copy.title}</h2>
      <p>{copy.line}</p>
      <div className="scan-thermal-actions">
        {onCameraOn ? (
          <button type="button" onClick={onCameraOn}>
            <Camera aria-hidden size={20} />
            Camera on
          </button>
        ) : level === 'slow' ? (
          <button type="button" onClick={onCameraOff}>
            <CameraOff aria-hidden size={20} />
            Camera off
          </button>
        ) : null}
        <button type="button" onClick={onType}>
          <Keyboard aria-hidden size={20} />
          Type a code
        </button>
      </div>
    </section>
  );
}
