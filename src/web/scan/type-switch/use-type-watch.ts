import { type ReactElement, useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { believe, believedType, bindTypeCheck, requestTypeCheck } from './state.ts';
import type { TypeSwitch } from './switch.ts';

/**
 * Reads the stored type on boot, on a 409 `DEVICE_TYPE_CHANGED` and when the session names another
 * type. The switch itself loads on first use, off the initial bundle.
 */
export function useTypeWatch(
  api: ScanApi,
  session: ScanSession | null,
  failed: boolean,
  refetch: () => Promise<void>,
): ReactElement | null {
  const [slate, setSlate] = useState<ReactElement | null>(null);
  const type = session?.scanner?.type;
  const loaded = session !== null;
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  useEffect(() => {
    let loading: Promise<TypeSwitch> | null = null;
    const load = () =>
      (loading ??= Promise.resolve(
        api.typeSwitch({
          reload: () => location.reload(),
          revoked: () => refetchRef.current(),
          onUnknown: setSlate,
        }),
      ));
    const unbind = bindTypeCheck(
      (res) =>
        void load().then(
          (s) => (res ? s.conflict(res) : s.check()),
          () => undefined,
        ),
    );
    return () => {
      unbind();
      void loading?.then(
        (s) => s.stop(),
        () => undefined,
      );
    };
  }, [api]);
  useEffect(() => {
    if (!loaded) return;
    const was = believedType();
    if (was === undefined && type) believe(type);
    if (was === undefined || was !== type || failed) requestTypeCheck();
  }, [type, loaded, failed]);
  return slate;
}
