import { useEffect, useState } from 'react';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import './look-ui.css';

/** Over the camera or reader stage while Look up is on: scans show the record. Never takes a tap. */
export function IdentifyStage() {
  return (
    <div className="scan-look-stage" data-testid="scan-look-stage" aria-hidden>
      <div className="scan-look-tag">
        <span>{SCAN_IDENTIFY_COPY.stageTag}</span>
        <small>{SCAN_IDENTIFY_COPY.hint}</small>
      </div>
    </div>
  );
}

/**
 * 1.2 s after a switch: "Look up on", or "Look up turned off" when the permission went away under
 * an open Look up. A status line, not a dialog; the animation is CSS.
 */
export function ModeFlash({ mode, dropped }: { mode: 'check_in' | 'identify'; dropped: boolean }) {
  const [shown, setShown] = useState<'on' | 'off' | null>(null);
  const [last, setLast] = useState(mode);
  const [wasDropped, setWasDropped] = useState(dropped);
  if (mode !== last || dropped !== wasDropped) {
    setLast(mode);
    setWasDropped(dropped);
    if (dropped && !wasDropped) setShown('off');
    else if (mode !== last && mode === 'identify') setShown('on');
    else setShown(null);
  }
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 1200);
    return () => clearTimeout(t);
  }, [shown]);
  if (!shown) return null;
  const copy = SCAN_IDENTIFY_COPY.flash;
  return (
    <div
      key={shown}
      role="status"
      className="scan-look-flash"
      data-off={shown === 'off' ? '' : undefined}
      data-testid="scan-look-flash"
    >
      <strong>{shown === 'off' ? copy.off : copy.on}</strong>
      {shown === 'on' ? <span>{copy.onSub}</span> : null}
    </div>
  );
}
