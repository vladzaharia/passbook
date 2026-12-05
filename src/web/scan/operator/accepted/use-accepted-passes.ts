import { createContext, useContext, useMemo } from 'react';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { AcceptedPass } from './accepted-model.ts';
import { previewPass, SAMPLE_TEMPLATE } from './preview-data.ts';

/**
 * Where the stack gets its passes. The default builds a neutral preview from the device's accepted
 * template names; a feed with each template's real preview data (and its Card and Paper) replaces it
 * by providing this context. A fetched feed (SK22, GET /scan/accepted-passes) maps each template's
 * preview pass-view and print designs to `AcceptedPass.data` (`card` and `paper` set where a design exists)
 * and `forms`, and provides a new source function when it loads.
 */
export type AcceptedSource = (session: ScanSession, now: Date) => AcceptedPass[];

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

export function useAcceptedPasses(session: ScanSession): AcceptedPass[] {
  const source = useContext(AcceptedSourceContext);
  // The clock only dates the preview; a new minute must not rebuild the stack.
  return useMemo(() => source(session, new Date()), [source, session]);
}
