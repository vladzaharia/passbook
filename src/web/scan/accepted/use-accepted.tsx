import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { AcceptedButton, AcceptedStack } from './accepted-entry.tsx';
import { AcceptedFrame } from './accepted-frame.tsx';
import { AcceptedPanel } from './accepted-panel.tsx';
import type { CurrentTemplate } from './model.ts';
import { type AcceptedSource, getAcceptedSource } from './source.ts';
import { useAcceptedPasses } from './use-accepted-passes.ts';

export interface AcceptedUi {
  /** Null where the surface is hidden: no source, no templates, or not a handheld or tablet. */
  entry: { count: number; open: () => void } | null;
  /** The phone thumb row's button. */
  button?: ReactNode;
  /** Start card props. */
  start?: { onAccepted: () => void };
  layer: ReactNode;
}

/**
 * Accepted passes on the handheld and tablet: the templates the device accepts, each drawn in its forms
 * from preview data. A verdict closes the sheet and shows at once; the camera never stops.
 */
export function useAccepted({
  session,
  source = getAcceptedSource(),
  handheld,
  phone,
  started,
  verdict,
  current,
  initialOpen = false,
}: {
  session: ScanSession;
  source?: AcceptedSource | null;
  handheld: boolean;
  phone: boolean;
  /** Scanning has started: the tablet's stack shows from then. */
  started: boolean;
  /** True while a scan result is on screen. */
  verdict: boolean;
  current?: CurrentTemplate | null;
  initialOpen?: boolean;
}): AcceptedUi {
  const on = handheld && source !== null && session.templates.length > 0;
  const [open, setOpen] = useState(initialOpen);
  const { state, retry } = useAcceptedPasses(on ? source : null, open);
  useEffect(() => {
    if (verdict) setOpen(false);
  }, [verdict]);
  if (!on) return { entry: null, layer: null };
  const count = state.status === 'ready' ? state.passes.length : session.templates.length;
  const show = () => setOpen(true);
  return {
    entry: { count, open: show },
    button: phone ? <AcceptedButton onOpen={show} /> : undefined,
    start: { onAccepted: show },
    layer: (
      <>
        {!phone && started ? <AcceptedStack count={count} onOpen={show} /> : null}
        {open ? (
          <AcceptedFrame onClose={() => setOpen(false)}>
            <AcceptedPanel state={state} onRetry={retry} current={current} />
          </AcceptedFrame>
        ) : null}
      </>
    ),
  };
}
