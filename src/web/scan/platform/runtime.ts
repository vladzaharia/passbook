import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { getMode } from '../../lib/mode.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { toFail } from '../api/to-fail.ts';
import { tagsPortOf } from '../assign/tags-port.ts';
import { createCamera } from '../camera/controller.ts';
import { createBus } from '../input/bus.ts';
import { protectedTapFor } from '../input/protected-tap.ts';
import type { RawRead } from '../input/types.ts';
import { createWebNfcSource } from '../input/web-nfc-source.ts';
import { createWedgeSource, WedgeFields } from '../input/wedge-source.ts';
import { createDirectionPin } from '../machine/direction-pin.ts';
import { createScanStore } from '../machine/store.ts';
import type { OfflineController } from '../offline/controller.ts';
import type { QueueView } from '../offline/queue-view.ts';
import { hydrateUnsure } from '../offline/unsure-store.ts';
import { reconcileScope, wipeLocal } from '../offline/wipe.ts';
import { visitForSession } from '../profile/visit-controller.ts';
import { sound } from '../sound/player.ts';
import type { Announcement } from '../ui/live-announcer.tsx';
import { cameraDisabledFor } from './camera-disabled.ts';
import { createCameraMode, driveCamera } from './camera-mode.ts';
import { cameraKey, setOwnCamera } from './camera-preference.ts';
import { chipText } from './chip-text.ts';
import { type ClaimsSlot, claimsOf } from './claims-slot.ts';
import { consoleCamera } from './console-camera.ts';
import { customerBrandingOf, customerSoundOf, customerZoneOf } from './customer-branding.ts';
import { draftPortOf } from './draft-port.ts';
import { focusTarget } from './focus-target.ts';
import { scanId } from './id.ts';
import { connectIdentify } from './identify-runtime.ts';
import { initialRuntimeState } from './initial-runtime-state.ts';
import { createKeyRuntime } from './key-runtime.ts';
import { createLiveSealer } from './live-sealer.ts';
import { openLocalStores } from './local-stores.ts';
import { nativeControls } from './native-controls.ts';
import { createNativeRuntime, managedShared } from './native-runtime.ts';
import { connectOffline } from './offline-runtime.ts';
import { watchPage } from './page-lifecycle.ts';
import { createReaderRuntime } from './reader-runtime.ts';
import { createRescan } from './rescan.ts';
import { sessionKey } from './session-key.ts';
import { systemClock } from './system-clock.ts';
import { createWakeLock } from './wake-lock.ts';

export async function createRuntime(
  session: ScanSession,
  api: ScanApi,
  video: () => HTMLVideoElement | null,
  announce: (message: Announcement) => void,
  slot?: ClaimsSlot,
) {
  const clock = systemClock;
  const notice = (text: string, polite = true) => announce({ text, polite, n: Date.now() });
  const sealer = await createLiveSealer(session);
  const { db, unsure, stores: localStores } = await openLocalStores(notice, sealer);
  let scanner = session.scanner;
  const cameraDisabled = () => cameraDisabledFor(session, scanner);
  await reconcileScope(localStores, {
    scannerId: scanner?.id ?? 'admin',
    mode: scanner?.mode ?? getMode(),
    eventId: session.event?.id ?? null,
  }).catch(() => notice('Local storage unavailable. Keep this page open.'));
  const state = initialRuntimeState(session, scanner, clock.now(), cameraDisabled());
  let offline: OfflineController | null = null;
  let identify: ReturnType<typeof connectIdentify> | null = null;
  if (scanner) state.unsure = await hydrateUnsure(unsure, scanner.id, clock.now());
  const fields = new WedgeFields();
  const webNfc = createWebNfcSource();
  const tagEnded = new Set<(why: 'cancelled' | 'timeout') => void>();
  const pin = createDirectionPin(clock);
  const wakeLock = createWakeLock(notice);
  const tapOnly = consoleCamera(
    createCamera(
      video,
      () => (session.formats.length ? session.formats : ['qr']),
      (read) => emit(read),
      (s) => store.dispatch({ type: 'camera', status: s }),
    ),
    {
      session: () => session,
      state: () => store.getSnapshot().state,
      dispatch: (event) => store.dispatch(event),
    },
  );
  const { camera } = tapOnly;
  const { claims, end: endClaims } = claimsOf(slot, clock, scanId);
  const visit = visitForSession(session, api, claims, clock);
  const store = createScanStore(
    {
      api,
      ...(visit === undefined ? {} : { visit }),
      draft: draftPortOf(session, api),
      tags: tagsPortOf(api),
      toFail,
      camera,
      clock,
      ids: { id: scanId },
      pin,
      unsure,
      offline: {
        decide: (...args) => void offline?.decide(...args),
        identify: (...args) => void offline?.identify(...args),
      },
      mode: { persist: (mode) => identify?.deps.mode.persist(mode) },
      scannerId: () => scanner?.id ?? null,
      base: () => ({}),
      audio: { unlock: sound.unlock },
      sound,
      wake: wakeLock,
      announce: notice,
      focus: focusTarget,
      chip: (chip) => notice(chipText(chip)),
      celebrate: () => undefined,
      wipe: () => {
        void wipeAll().catch(() => notice('Could not clear stored scans.', false));
      },
    },
    state,
  );
  offline = connectOffline({
    scanner,
    api,
    stores: localStores,
    db,
    clock,
    store,
    sealer,
    session: () => session,
  });
  identify = connectIdentify({ store, api, meta: localStores.meta, clock, session: () => session });
  const wipeAll = async () => {
    await identify?.notes.clear();
    await wipeLocal(localStores);
  };
  const readers = createReaderRuntime({
    clock,
    notice,
    role: () => scanner?.deviceRole,
    externalReady: () => native?.readers?.externalReady() ?? false,
  });
  const bus = createBus({
    dispatch: store.dispatch,
    clock,
    ids: { id: scanId },
    origins: [location.origin],
  });
  // The hardware panel's Test: every source's reads go nowhere while it is open.
  let held = false;
  let privateCapture = () => false;
  let key = sessionKey(session);
  let autoStarted = false;
  const idle = ({ state: s } = store.getSnapshot()) => !s.started || s.block || document.hidden;
  const rescan = createRescan(() => store.getSnapshot().state.unsure, clock);
  const emit = (read: RawRead) => {
    if (held || privateCapture() || claims.route(read) || idle()) return null;
    if (rescan.take(read, bus)) return null;
    const input = bus.emit(read);
    const loop = store.getSnapshot().state.loop;
    return 'input' in loop && loop.input.id === input.id ? input.id : null;
  };
  const syncCameraMode = createCameraMode({
    disabled: cameraDisabled,
    state: () => store.getSnapshot().state,
    dispatch: store.dispatch,
    camera,
  });
  const nativeRuntime = createNativeRuntime({
    session: () => session,
    dispatch: (read) => rescan.stamp(read, bus),
    now: () => clock.now(),
    held: () => held || privateCapture(),
    claim: (read) => claims.route(read),
    idle: () => Boolean(idle()),
    notice,
    snapshot: store.getSnapshot,
    nfcReader: () => scanner?.settings.reader === 'nfc',
    syncCameraMode,
    turnCamera: () => tapOnly.turn(() => wakeLock.requestQuiet()),
    refreshCamera: () => camera.refresh(),
    diagnostics: (body) => api.appDiagnostics(body),
    tagEnded,
    fail: (key) => store.dispatch({ type: 'fail', key, error: 'timeout' }),
    readers: readers.native,
  });
  const native = nativeRuntime.native;
  if (native?.shared) privateCapture = native.shared.pending;
  const stopWedge = createWedgeSource({
    clock,
    fields,
    eventTime: true,
    onFocus: (focused) => store.dispatch({ type: 'focus', focused }),
    onBadLayout: (badLayout) => store.dispatch({ type: 'reader', reader: { badLayout } }),
    keyboardTag: readers.keyboardTag,
  }).start((read) => emit(read));
  const stopWebNfc = webNfc.start((read) => emit(read));
  const stopReaders = readers.source.start((read) => emit(read));
  const stopPage = watchPage({
    store,
    camera,
    wakeLock,
    native: () => native,
    offline: () => offline,
    identify: () => identify,
    autoStarted: () => autoStarted,
  });
  let pending: ScanSession | null = null;
  const applyPending = () => {
    const next = pending;
    const current = store.getSnapshot().state;
    if (!next?.scanner || current.loop.s !== 'ready' || current.overlay) return;
    pending = null;
    const changed = managedShared(session) !== managedShared(next);
    session = next;
    const advertised = readers.native.advertise();
    scanner = next.scanner;
    if (changed || advertised !== readers.native.advertise()) native?.rehello();
    store.configure(
      next.event?.unitAdmission && scanner.mode === 'test'
        ? { ...scanner.settings, whenOffline: 'list' }
        : scanner.settings,
      next.counts,
    );
    syncCameraMode();
    tapOnly.turn(() => wakeLock.requestQuiet());
  };
  const stopVisit = visit?.subscribe(() => {
    if (visit.active()) native?.customerStatus('ready');
  });
  const unsubscribe = store.subscribe(() => {
    applyPending();
    const s = store.getSnapshot().state;
    driveCamera(camera, s);
    if (visit?.active()) native?.customerStatus('ready');
    else nativeRuntime.sync(s);
  });
  return {
    store,
    visit,
    pin,
    clear: wipeAll,
    /** Send what is queued now: the shift sheet's Sync now. */
    syncNow: () => offline?.kick(),
    units: () => (session.unitAuthority ? offline?.units : undefined),
    /** What is saved on the device and waiting to sync, for the shift sheet. */
    queueRows: (): Promise<QueueView[]> => offline?.queueRows() ?? Promise.resolve([]),
    rollCallQueue: localStores.meta,
    /** A person note written offline; it goes up on the next contact. */
    notes: identify.notes,
    fields,
    emit,
    /** A held claim owns the screen: a tap cannot check anyone in behind the sheet. */
    checkIn: (...args: Parameters<typeof store.checkIn>) => {
      if (!claims.held() && !privateCapture()) store.checkIn(...args);
    },
    camera,
    tapCamera: tapOnly.tap,
    /** A resize or fold moved the surface: close or reopen the camera as the new one needs. */
    turnCamera: () => tapOnly.turn(() => wakeLock.requestQuiet()),
    closeCamera: tapOnly.close,
    ...nativeControls(() => native, store, tagEnded),
    /** The bar's camera toggle: remembered here, then the camera follows it. */
    setCamera(on: boolean) {
      setOwnCamera(cameraKey(scanner?.id, session.staff?.id), on ? 'on' : 'off');
      syncCameraMode();
    },
    announce: notice,
    claims,
    protectedTap: protectedTapFor(claims, api),
    hold(on: boolean) {
      held = on;
    },
    webNfc,
    ...readers.view,
    keying: createKeyRuntime(native, readers.view),
    update(next: ScanSession) {
      const nextKey = sessionKey(next);
      if (nextKey !== key) {
        visit?.invalidate();
        claims.reset();
      }
      key = nextKey;
      native?.customerBranding(
        customerBrandingOf(next),
        customerSoundOf(next),
        customerZoneOf(next),
      );
      identify?.update(next);
      pending = next;
      void sealer.refresh(next);
      applyPending();
      offline?.rescope();
    },
    start() {
      store.dispatch({ type: 'start' });
      native?.start();
    },
    /** The operator view opens on load: no Start card, no gesture. Audio unlocks on the first one. */
    startOperator() {
      autoStarted = true;
      store.dispatch({ type: 'start', auto: true });
      if (!document.hidden) wakeLock.requestQuiet();
      native?.start();
    },
    unlockAudio: sound.unlock,
    resume() {
      store.dispatch({ type: 'resume' });
      native?.start();
    },
    dispose() {
      visit?.cancel();
      endClaims();
      stopVisit?.();
      unsubscribe();
      offline?.dispose();
      stopWedge();
      stopWebNfc();
      stopReaders();
      nativeRuntime.dispose();
      camera.stop();
      wakeLock.release();
      store.dispose();
      pin.dispose();
      db?.close();
      stopPage();
    },
  };
}
export type ScanRuntime = Awaited<ReturnType<typeof createRuntime>>;
