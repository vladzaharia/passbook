import { lazy, Suspense, useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { sessionCsrfToken } from '../lib/api.ts';
import { errorMessage } from '../lib/errors.ts';
import { endSession, leaveSignedOut } from '../lib/session.ts';
import type { ScanApi } from './api/scan-api.ts';
import type { useTagUi } from './assign/use-tag-ui.tsx';
import { useManageGrant } from './boot/use-manage-grant.ts';
import { usePlatformSession } from './boot/use-platform-session.ts';
import { setReaderSheet } from './hardware/reader-store.ts';
import type { MachineEvent } from './machine/access-events.ts';
import type { ScanState } from './machine/types.ts';
import { saveDevicePref } from './platform/device-prefs.ts';
import { canBuzz } from './platform/haptics.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { useSharedVisit } from './profile/use-shared-visit.ts';
import { usePush } from './push/use-push.ts';
import { dropPush } from './push/web-push.ts';
import { menuAccess } from './ui/menu-access.ts';
import { type CameraChoice, ScanMenu, type ScanMenuProps } from './ui/scan-menu.tsx';
import type { ScanPanel } from './ui/scan-overlays.tsx';
import { SoundSheet } from './ui/sound-sheet.tsx';

const ScanHardware = lazy(() =>
  import('./hardware/hardware-control.tsx').then((m) => ({ default: m.ScanHardware })),
);

/** The scanner menu wired to the loop (prefs, camera, staff, mode, shift, leave), with the hardware sheet (opened from the bar) beside it. */
export function LoopMenu(p: {
  s: ScanState;
  session: ScanSession;
  api: ScanApi;
  runtime: ScanRuntime;
  tags: ReturnType<typeof useTagUi>;
  dispatch: (event: MachineEvent) => void;
  refetch: () => Promise<void>;
  leave: () => void;
  operator: boolean;
  duoLayout: boolean;
  readerUsable: boolean;
  cameraChoice: CameraChoice;
  setCameraChoice: (choice: CameraChoice) => void;
  setCameraError: (message: string) => void;
  showPanel: (panel: ScanPanel) => void;
  onAccepted?: (() => void) | undefined;
  practice?: ScanMenuProps['practice'];
}) {
  const { s, session, api, runtime, dispatch, refetch } = p;
  const [soundOpen, setSoundOpen] = useState(false);
  const setSound = (value: boolean) => dispatch({ type: 'prefs', prefs: { sound: value } });
  const setPref = (key: 'sunlight' | 'leftHand', value: boolean) => {
    saveDevicePref(key, value);
    dispatch({ type: 'prefs', prefs: { [key]: value } });
  };
  const push = usePush(api, session.principal === 'scanner' && Boolean(session.staff));
  const platform = usePlatformSession();
  const orgId = session.workspace?.session.orgId;
  const manageGrant = useManageGrant(orgId, session.principal === 'admin' || Boolean(platform));
  const access = menuAccess({
    principal: session.principal,
    staffRole: session.staff?.role,
    hasPolarisSession: Boolean(platform),
    manageGrant,
    workspace: session.workspace
      ? { orgId: session.workspace.session.orgId, sessionId: session.workspace.session.id }
      : null,
  });
  const onShared = useSharedVisit(runtime, session, api, s, refetch);
  const menu = (
    <ScanMenu
      sound={s.prefs.sound}
      onSound={setSound}
      onSoundSheet={() => setSoundOpen(true)}
      holdResults={s.prefs.holdResults}
      onHoldResults={(value) => dispatch({ type: 'prefs', prefs: { holdResults: value } })}
      handheld={{
        sunlight: s.prefs.sunlight,
        leftHand: s.prefs.leftHand,
        onSunlight: (value: boolean) => setPref('sunlight', value),
        onLeftHand: (value: boolean) => setPref('leftHand', value),
        canBuzz: canBuzz(),
      }}
      camera={p.cameraChoice}
      cameraAvailable={!p.operator || p.duoLayout}
      canSwitchStaff={Boolean(session.staff)}
      onSwitchStaff={() =>
        void dropPush(api)
          .then(() => api.staffSignOut())
          .then(refetch, (error) => p.setCameraError(errorMessage(error)))
      }
      hasWide={runtime.camera.hasWide()}
      onCamera={(choice) => {
        p.setCameraChoice(choice);
        runtime.camera.choose(choice);
      }}
      push={push}
      tags={p.tags.menu}
      practice={p.practice}
      hasReader={p.readerUsable}
      onReaderTips={() => p.showPanel('tips')}
      onReader={() => setReaderSheet(true)}
      onAccepted={p.onAccepted}
      onShared={onShared}
      onShift={() => p.showPanel('shift')}
      onEndShift={() => p.showPanel('end')}
      onManage={access.manage ? () => window.location.assign(access.manageHref) : undefined}
      onAddScanner={
        access.addScanner && access.addScannerHref
          ? () => window.location.assign(access.addScannerHref as string)
          : undefined
      }
      onPolarisSignOut={
        access.polarisSignOut
          ? () =>
              void sessionCsrfToken()
                .then((token) => endSession(token, { next: '/scan' }))
                // The server's target is the sign-in page or the IdP's end-session, which returns
                // there. The session is revoked either way, so the scanner reloads itself.
                .then(
                  () => leaveSignedOut('/scan', '/scan'),
                  (error) => p.setCameraError(errorMessage(error)),
                )
          : undefined
      }
      leave={session.principal === 'admin' ? 'stop-admin' : 'unpair'}
      onLeave={p.leave}
    />
  );
  return (
    <>
      <Suspense fallback={null}>
        <ScanHardware
          {...{ runtime, s }}
          lens={[p.cameraChoice, p.setCameraChoice]}
          camera={!p.operator || p.duoLayout}
          readerUsable={p.readerUsable}
        />
      </Suspense>
      {menu}
      {soundOpen ? (
        <SoundSheet on={s.prefs.sound} onToggle={setSound} onClose={() => setSoundOpen(false)} />
      ) : null}
    </>
  );
}
