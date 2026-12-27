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
  // Keep the same element through dismissal so the fade can finish.
  const last = useRef<{ kind: Exclude<Tint, 'none'>; key: typeof restartKey }>({
    kind: 'slate',
    key: undefined,
  });
  if (tint !== 'none') last.current = { kind: tint, key: restartKey };
  const { kind, key } = last.current;
  // A keyed scan can finish drawing as it fades. Unkeyed previews restart on the tint change.
  const sweep = key !== undefined || tint !== 'none';
  return (
    <div
      aria-hidden
      className="scan-layer scan-tint"
      data-tint={tint}
      data-windowed={windowed ? '' : undefined}
      data-frame={frame && windowed ? '' : undefined}
    >
      {KINDS.map((color) => (
        <div key={`${color}-${key}`} className="scan-wash" data-kind={color} />
      ))}
      {frame && windowed ? (
        <div
          key={key}
          className="scan-frame"
          data-kind={kind}
          data-sweep={sweep ? '' : undefined}
        />
      ) : null}
    </div>
  );
}
