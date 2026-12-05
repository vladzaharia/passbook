import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { AcceptedButton, AcceptedStack } from './accepted-entry.tsx';
import { AcceptedFrame } from './accepted-frame.tsx';
import { AcceptedPanel, type FormsState } from './accepted-panel.tsx';
import { type AcceptedSource, type AcceptedTemplate, getAcceptedSource } from './source.ts';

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
 * Accepted passes on the handheld and tablet: the templates the session takes, each drawn in its forms
 * from preview data. A verdict closes the sheet and shows at once; the camera never stops.
 */
export function useAccepted({
  session,
  source = getAcceptedSource(),
  handheld,
  phone,
  started,
  verdict,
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
  initialOpen?: boolean;
}): AcceptedUi {
  const templates: AcceptedTemplate[] = session.templates.map((t) => ({ id: t.id, name: t.name }));
  const on = handheld && source !== null && templates.length > 0;
  const [open, setOpen] = useState(initialOpen);
  const [index, setIndex] = useState(0);
  const [states, setStates] = useState<Record<string, FormsState>>({});
  const tries = useRef(new Set<string>());
  const id = templates[Math.min(index, templates.length - 1)]?.id;
  const load = useCallback(
    (templateId: string) => {
      if (!source) return;
      setStates((m) => ({ ...m, [templateId]: { s: 'loading' } }));
      source.forms(templateId).then(
        (data) => setStates((m) => ({ ...m, [templateId]: { s: 'ready', data } })),
        () => setStates((m) => ({ ...m, [templateId]: { s: 'error' } })),
      );
    },
    [source],
  );
  useEffect(() => {
    if (!open || !id || tries.current.has(id)) return;
    tries.current.add(id);
    load(id);
  }, [open, id, load]);
  useEffect(() => {
    if (verdict) setOpen(false);
  }, [verdict]);
  if (!on) return { entry: null, layer: null };
  const state: FormsState = (id && states[id]) || { s: 'loading' };
  const sheet = open ? (
    <AcceptedFrame onClose={() => setOpen(false)}>
      <AcceptedPanel
        templates={templates}
        index={index}
        onIndex={setIndex}
        state={state}
        onRetry={() => id && load(id)}
      />
    </AcceptedFrame>
  ) : null;
  return {
    entry: { count: templates.length, open: () => setOpen(true) },
    button: phone ? <AcceptedButton onOpen={() => setOpen(true)} /> : undefined,
    start: { onAccepted: () => setOpen(true) },
    layer: (
      <>
        {!phone && started ? (
          <AcceptedStack count={templates.length} onOpen={() => setOpen(true)} />
        ) : null}
        {sheet}
      </>
    ),
  };
}
