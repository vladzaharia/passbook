import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { useAccepted } from './accepted/use-accepted.tsx';
import type { ScanApi } from './api/scan-api.ts';
import type { ScanState } from './machine/types.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { usePracticeLayer } from './practice-ui/practice-layer.tsx';

/** The loop's two sheet layers: practice and Accepted passes. */
export function useLoopLayers(p: {
  api: ScanApi;
  session: ScanSession;
  s: ScanState;
  runtime: ScanRuntime;
  workspace: unknown;
  handheld: boolean;
  phone: boolean;
  result: Parameters<typeof useAccepted>[0]['result'];
  verdictKey: number | string | null;
}) {
  const { api, session, s, runtime, workspace, handheld, phone, result, verdictKey } = p;
  const practice = usePracticeLayer({
    api,
    session,
    s,
    now: Date.now,
    store: runtime.rollCallQueue,
    round: workspace ? 'desk' : 'scanner',
  });
  const acc = useAccepted({ session, handheld, phone, started: s.started, result, verdictKey });
  return { practice, acc };
}
