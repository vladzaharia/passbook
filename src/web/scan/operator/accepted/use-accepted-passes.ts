import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { AcceptedPass } from './accepted-model.ts';
import { previewPass, SAMPLE_TEMPLATE } from './preview-data.ts';

/**
 * Where the stack gets its passes: now, or later. The default builds a neutral preview from the
 * device's accepted template names. A fetched feed (SK22, GET /scan/accepted-passes) returns a promise
 * of each template's preview pass-view and print designs, mapped to `AcceptedPass.data` (`card` and
 * `paper` set where a design exists) and `forms`; provide it through `AcceptedSourceContext`.
 */
export type AcceptedSource = (
  session: ScanSession,
  now: Date,
) => AcceptedPass[] | Promise<AcceptedPass[]>;

/** What the Desk draws: a quiet strip while it loads or when it failed, the stack once it has passes. */
export type AcceptedState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; passes: AcceptedPass[] };

export const previewSource: AcceptedSource = (session, now) => {
  const org = {
    name: session.scanner?.orgName ?? 'Your organisation',
    color: session.branding?.accent ?? null,
  };
  const zone = session.workspace?.session.timeZone ?? session.scanner?.timeZone ?? 'UTC';
  const listed = session.templates.length > 0 ? session.templates : [SAMPLE_TEMPLATE];
  return listed.map((t) => previewPass(t, org, now, zone));
};

export const AcceptedSourceContext = createContext<AcceptedSource>(previewSource);

export function useAcceptedPasses(session: ScanSession): AcceptedState {
  const source = useContext(AcceptedSourceContext);
  // The clock only dates the preview; a new minute must not rebuild the stack.
  const first = useMemo(() => source(session, new Date()), [source, session]);
  const [state, setState] = useState<AcceptedState>(
    Array.isArray(first) ? { status: 'ready', passes: first } : { status: 'loading' },
  );
  useEffect(() => {
    if (Array.isArray(first)) {
      setState({ status: 'ready', passes: first });
      return;
    }
    let live = true;
    setState({ status: 'loading' });
    first.then(
      (passes) => live && setState({ status: 'ready', passes }),
      () => live && setState({ status: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [first]);
  return state;
}
