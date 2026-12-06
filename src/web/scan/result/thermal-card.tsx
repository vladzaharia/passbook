import { CameraOff, Keyboard, Thermometer } from 'lucide-react';
import './thermal-card.css';

export type ThermalLevel = 'slow' | 'off';

const COPY = {
  slow: { title: 'Camera slowed', line: 'Phone is hot' },
  off: { title: 'Camera off', line: 'Phone is too hot' },
} as const;

/**
 * The phone is running hot. At `slow` the camera scans less often and the card offers to switch it off;
 * at `off` the camera is stopped. Reader, NFC and typed codes stay live at both levels.
 */
export function ThermalCard({
  level,
  onCameraOff,
  onType,
}: {
  level: ThermalLevel;
  onCameraOff?: (() => void) | undefined;
  onType?: (() => void) | undefined;
}) {
  const copy = COPY[level];
  return (
    <section className="scan-thermal" data-level={level} data-testid="scan-thermal">
      <Thermometer aria-hidden className="scan-thermal-icon" size={20} />
      <h2>{copy.title}</h2>
      <p>{copy.line}</p>
      <div className="scan-thermal-actions">
        {level === 'slow' ? (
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
