import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { errorMessage } from '../lib/errors.ts';
import type { ScanApi } from './api/scan-api.ts';
import { WedgeFieldsContext } from './input/wedge-field.tsx';
import type { ScanState } from './machine/types.ts';
import { ScanStoreContext } from './machine/use-scan-machine.ts';
import { ScanAssetScope } from './platform/asset-scope.ts';
import type { ClaimsSlot } from './platform/claims-slot.ts';
import { createRuntime, type ScanRuntime } from './platform/runtime.ts';

const ScanLoop = lazy(() => import('./scan-loop.tsx').then((m) => ({ default: m.ScanLoop })));

import { suppressStaffAutoStart } from './boot/staff-join.ts';
import { dropPush } from './push/web-push.ts';
import type { Announcement } from './ui/live-announcer.tsx';
import { ScanShell } from './ui/scan-shell.tsx';
import { StageChecking } from './ui/stage.tsx';

export function Paired({
  session,
  api,
  refetch,
  claims,
  onMachine,
}: {
  session: ScanSession;
  api: ScanApi;
  refetch: () => Promise<void>;
  /** The boot's claims: the quiet window of a sign-in carries over to the door. */
  claims?: ClaimsSlot;
  onMachine: (state: ScanState | null) => void;
}) {
  const [runtime, setRuntime] = useState<ScanRuntime | null>(null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  useEffect(() => {
    let active = true;
    let instance: ScanRuntime | null = null;
    setRuntime(null);
    void createRuntime(sessionRef.current, api, () => videoRef.current, setAnnouncement, claims)
      .then((next) => {
        if (!active) {
          next.dispose();
          return;
        }
        instance = next;
        setRuntime(next);
      })
      .catch((error) =>
        setAnnouncement({ text: errorMessage(error), polite: false, n: Date.now() }),
      );
    return () => {
      active = false;
      instance?.dispose();
    };
  }, [api, claims]);
  // Revoke a previous operator's visit before the next session can paint or accept a tap.
  useLayoutEffect(() => {
    runtime?.update(session);
  }, [runtime, session]);
  useEffect(() => {
    if (!runtime) return;
    const update = () => onMachine(runtime.store.getSnapshot().state);
    update();
    return runtime.store.subscribe(update);
  }, [runtime, onMachine]);
  if (!runtime) return <ScanShell cardMode="boot" card={<StageChecking />} />;
  return (
    <ScanAssetScope.Provider
      value={
        session.principal === 'admin' && session.scanner
          ? {
              orgId: session.scanner.orgId,
              setupId: session.scanner.id,
              timeZone: session.scanner.timeZone,
            }
          : undefined
      }
    >
      <ScanStoreContext.Provider value={runtime.store}>
        <WedgeFieldsContext.Provider value={runtime.fields}>
          <Suspense fallback={null}>
            <ScanLoop
              runtime={runtime}
              session={session}
              api={api}
              videoRef={videoRef}
              announcement={announcement}
              refetch={refetch}
              leave={() => {
                if (session.principal === 'admin') {
                  location.assign('/admin/scanning');
                  return;
                }
                suppressStaffAutoStart();
                void runtime
                  .clear()
                  .then(() => dropPush(api))
                  .then(() => api.signOut())
                  .then(
                    () => location.reload(),
                    (error) =>
                      setAnnouncement({ text: errorMessage(error), polite: false, n: Date.now() }),
                  );
              }}
            />
          </Suspense>
        </WedgeFieldsContext.Provider>
      </ScanStoreContext.Provider>
    </ScanAssetScope.Provider>
  );
}
