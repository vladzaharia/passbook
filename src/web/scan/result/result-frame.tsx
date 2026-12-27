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
 * The wash leaves the reticle clear. A new scan restarts the border and wash together,
 * even when two consecutive scans have the same verdict.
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
  const last = useRef<Exclude<Tint, 'none'>>('slate');
  if (tint !== 'none') last.current = tint;
  return (
    <div
      aria-hidden
      className="scan-layer scan-tint"
      data-tint={tint}
      data-windowed={windowed ? '' : undefined}
      data-frame={frame && windowed ? '' : undefined}
    >
      {KINDS.map((kind) => (
        <div key={`${kind}-${restartKey}`} className="scan-wash" data-kind={kind} />
      ))}
      {frame && windowed ? (
        <div key={restartKey} className="scan-frame" data-kind={last.current} />
      ) : null}
    </div>
  );
}
