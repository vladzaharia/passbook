import { useSyncExternalStore } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanState } from '../machine/types.ts';
import { managedShared } from '../platform/native-runtime.ts';
import type { ScanRuntime } from '../platform/runtime.ts';

const disabled = () => false;
const absent = () => () => undefined;

export function useSharedVisit(
  runtime: ScanRuntime,
  session: ScanSession,
  api: ScanApi,
  state: ScanState,
  refetch: () => Promise<void>,
) {
  const { sharedCapture: reader, visit } = runtime;
  const available = useSyncExternalStore(
    reader?.subscribe ?? absent,
    reader?.available ?? disabled,
  );
  if (
    !visit ||
    !reader ||
    !available ||
    !managedShared(session) ||
    !state.online ||
    !state.started ||
    state.loop.s !== 'ready' ||
    state.block ||
    state.overlay ||
    state.armed ||
    state.posture !== 'door'
  )
    return undefined;
  return () => {
    const current = runtime.store.getSnapshot().state;
    if (
      !reader.available() ||
      runtime.claims.held() ||
      current.loop.s !== 'ready' ||
      !current.online ||
      current.overlay ||
      current.block ||
      current.armed ||
      current.posture !== 'door'
    )
      return;
    visit.startShared({ capture: reader.capture, reserve: api.reserveSharedPresentation }, () => {
      void refetch().catch(() => runtime.announce('Check the visit at the desk.', false));
    });
  };
}
