import { useRef } from 'react';
import './result-frame.css';

export type Tint = 'green' | 'amber' | 'red' | 'slate' | 'none';

const KINDS = ['green', 'amber', 'red', 'slate'] as const;

/**
 * The result-frame setting for this scanner. IM-C (#1190) owns the contract: `resultFrameOf` in
 * `shared/scan-defaults.ts` (org `scan.resultFrame`, default true, per-scanner `boolean | null`).
 * Until it lands the frame is on; swapping in `resultFrameOf` changes only this body.
 */
export function useResultFrameSetting(): boolean {
  return true;
}

/**
 * The verdict's colour over the camera: a wash that leaves the reticle window clear and a frame
 * band around the screen. One pre-painted layer per kind, so a verdict only changes opacity and
 * transform; the verdict text never waits on it. `windowed` is a scanner device (handheld or
 * tablet); other surfaces keep a full wash. A new scan with the frame already up restarts it.
 */
export function ResultFrame({
  tint,
  windowed = true,
  frame = true,
  restartKey,
}: {
  tint: Tint;
  windowed?: boolean;
  frame?: boolean;
  restartKey?: string | number | undefined;
}) {
  const pulses = useRef({ key: restartKey, n: 0 });
  if (pulses.current.key !== restartKey) {
    pulses.current = { key: restartKey, n: pulses.current.n + 1 };
  }
  const last = useRef<Exclude<Tint, 'none'>>('slate');
  if (tint !== 'none') last.current = tint;
  return (
    <div
      aria-hidden
      className="scan-layer scan-tint"
      data-tint={tint}
      data-windowed={windowed ? '' : undefined}
      data-frame={frame ? '' : undefined}
    >
      {windowed ? null : <div className="scan-scrim" />}
      {KINDS.map((kind) => (
        <div key={`${kind}-${pulses.current.n}`} className="scan-wash" data-kind={kind} />
      ))}
      {frame ? (
        <div
          key={pulses.current.n}
          className="scan-frame"
          data-kind={last.current}
          data-restart={pulses.current.n > 0 ? '' : undefined}
        />
      ) : null}
    </div>
  );
}
