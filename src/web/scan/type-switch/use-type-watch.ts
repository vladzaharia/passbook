import { type ReactElement, useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { TypeSwitch } from './switch.ts';

/**
 * Hands the session type to the switch, which reads the stored type on boot, on a 409
 * `DEVICE_TYPE_CHANGED` and when the session names another type. It loads with the lazy API chunk.
 */
export function useTypeWatch(
  api: ScanApi,
  session: ScanSession | null,
  failed: boolean,
  refetch: () => Promise<void>,
): ReactElement | null {
  const [slate, setSlate] = useState<ReactElement | null>(null);
  const type = session?.scanner?.type;
  // An admin principal has no device type: the server refuses it, so nothing is watched.
  const admin = session ? session.principal === 'admin' : undefined;
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  const loading = useRef<Promise<TypeSwitch> | null>(null);
  useEffect(() => {
    const load = Promise.resolve(
      api.typeSwitch({
        reload: () => location.reload(),
        revoked: () => refetchRef.current(),
        onUnknown: setSlate,
      }),
    );
    loading.current = load;
    return () => {
      loading.current = null;
      void load.then(
        (s) => s.stop(),
        () => undefined,
      );
    };
  }, [api]);
  useEffect(() => {
    if (admin === false)
      void loading.current?.then(
        (s) => s.observe(type, failed),
        () => undefined,
      );
  }, [type, admin, failed]);
  return slate;
}
