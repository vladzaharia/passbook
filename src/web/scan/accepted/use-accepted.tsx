import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { AcceptedButton, AcceptedStack } from './accepted-entry.tsx';
import { AcceptedFrame } from './accepted-frame.tsx';
import { AcceptedPanel } from './accepted-panel.tsx';
import type { CurrentTemplate } from './model.ts';
import { type AcceptedSource, useAcceptedSource } from './source.ts';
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
  source: sourceProp,
  handheld,
  phone,
  started,
  result = null,
  initialOpen = false,
}: {
  session: ScanSession;
  source?: AcceptedSource | null;
  handheld: boolean;
  phone: boolean;
  /** Scanning has started: the tablet's stack shows from then. */
  started: boolean;
  /** The scan result on screen, if any: it closes a phone's sheet, and its template reads This pass. */
  result?: {
    template: CurrentTemplate | null;
    scanId?: string | null | undefined;
    kind?: string | undefined;
    reason?: string | null | undefined;
  } | null;
  initialOpen?: boolean;
}): AcceptedUi {
  const installed = useAcceptedSource();
  const source = sourceProp === undefined ? installed : sourceProp;
  const current = result?.template ?? null;
  // One key per verdict, so a verdict that replaces another still counts as a new one.
  const verdict = result
    ? `${result.scanId ?? ''}|${result.kind ?? ''}|${result.reason ?? ''}|${current?.id ?? current?.name ?? ''}`
    : null;
  const on = handheld && source !== null && session.templates.length > 0;
  const [open, setOpen] = useState(initialOpen);
  const { state, retry } = useAcceptedPasses(on ? source : null, open);
  // A phone's verdict fills the screen, so it closes the sheet; a tablet shows both, and the sheet marks This pass.
  useEffect(() => {
    if (verdict !== null && phone) setOpen(false);
  }, [verdict, phone]);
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
