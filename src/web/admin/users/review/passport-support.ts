import { useLayoutEffect, useState } from 'react';
import { trustedWorkerUrl } from '@/web/lib/trusted-worker-url.ts';
import passportUrl from './passport.worker.ts?worker&url';

/** Keep the same tested worker for the capture. A probe carries no document or date. */
export function usePassportWorker(enabled: boolean) {
  const [ready, setReady] = useState<{ worker: Worker; generation: number }>();
  const [generation, setGeneration] = useState(0);
  useLayoutEffect(() => {
    setReady(undefined);
    if (
      !enabled ||
      typeof navigator.mediaDevices?.getUserMedia !== 'function' ||
      typeof HTMLVideoElement.prototype.requestVideoFrameCallback !== 'function' ||
      typeof HTMLVideoElement.prototype.cancelVideoFrameCallback !== 'function'
    )
      return;
    let active = true;
    let probe: Worker | undefined;
    const stop = () => {
      if (!active) return;
      active = false;
      window.clearTimeout(timeout);
      probe?.terminate();
    };
    const timeout = window.setTimeout(stop, 3000);
    try {
      probe = new Worker(trustedWorkerUrl(passportUrl), { type: 'module' });
      probe.onerror = probe.onmessageerror = () => {
        if (active) setReady(undefined);
        stop();
      };
      probe.onmessage = ({ data }) => {
        if (!active) return;
        if (data !== true) return stop();
        window.clearTimeout(timeout);
        if (!probe) return;
        probe.onmessage = null;
        setReady({ worker: probe, generation });
      };
      probe.postMessage('probe');
    } catch {
      stop();
    }
    return stop;
  }, [enabled, generation]);
  return {
    worker: enabled && ready?.generation === generation ? ready.worker : undefined,
    reset: () => setGeneration((value) => value + 1),
  };
}
