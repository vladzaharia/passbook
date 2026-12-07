import type { ScanStore } from '../machine/store.ts';
import type { OfflineController } from '../offline/controller.ts';
import type { connectIdentify } from './identify-runtime.ts';
import type { createNativeRuntime } from './native-runtime.ts';
import type { createWakeLock } from './wake-lock.ts';

/** The page going online, offline, hidden or visible: what each does to the queue, camera and reader. */
export function watchPage(a: {
  store: ScanStore;
  camera: { stop(): void };
  wakeLock: ReturnType<typeof createWakeLock>;
  native: () => ReturnType<typeof createNativeRuntime>['native'];
  offline: () => OfflineController | null;
  identify: () => ReturnType<typeof connectIdentify> | null;
  autoStarted: () => boolean;
}): () => void {
  const { store, camera, wakeLock } = a;
  const onOnline = () => {
    store.dispatch({ type: 'online', online: navigator.onLine });
    if (navigator.onLine) a.offline()?.kick();
    a.identify()?.online();
  };
  const onVisible = () => {
    store.dispatch({ type: 'visible', visible: !document.hidden });
    if (!document.hidden) a.offline()?.kick();
    if (!document.hidden) {
      const current = store.getSnapshot().state;
      if (current.started && !current.block && current.loop.s !== 'paused') a.native()?.start();
      if (current.started && a.autoStarted() && !wakeLock.held()) wakeLock.requestQuiet();
    }
    if (document.hidden) {
      camera.stop();
      if (store.getSnapshot().state.camera !== 'disabled')
        store.dispatch({ type: 'camera', status: 'off' });
      a.native()?.stop();
      wakeLock.release();
    }
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
