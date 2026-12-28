import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { toFail } from '../api/to-fail.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { performCompact } from './perform-compact.ts';
import { createKeyPerform } from './perform-key.ts';
import type { Perform } from './runner-types.ts';
import { KeyOverlay } from './ui/key-overlay.tsx';
import { keyView } from './ui/key-view.ts';
import { type TagJobHandle, useTagJob } from './use-tag-job.ts';

/** The first transport that can key, built-in before USB: the job does not name one. */
export function performKeyOn(keying: Pick<ScanRuntime['keying'], 'bridge'>): Perform {
  return (job, ctx) => {
    const bridge = job.kind === 'key' ? (keying.bridge('builtin') ?? keying.bridge('usb')) : null;
    return bridge ? createKeyPerform(bridge)(job, ctx) : Promise.resolve({ type: 'unavailable' });
  };
}

export interface DeviceKeyJob {
  /** The overlay while a `key` job shows; null otherwise. */
  card: ReactNode;
  /** The capsule says "Keying tags" while the overlay shows, until the job is done. */
  keying: boolean;
  handle: TagJobHandle;
}

/**
 * Runs the Console's `key` jobs on this device and shows them. Other job kinds are not run here, so they
 * end as not available. Off outside a native shell and on screens (customer, kiosk, monitor).
 */
export function useDeviceKeyJob(o: {
  runtime: Pick<ScanRuntime, 'keying'>;
  session: ScanSession;
  api: Pick<ScanApi, 'tagJobs'>;
  hub: { up: boolean; connect: Parameters<typeof useTagJob>[0]['connect'] };
  busy: boolean;
  onClosed?: () => void;
}): DeviceKeyJob {
  const { keying } = o.runtime;
  const [accept, setAccept] = useState<(() => void) | null>(null);
  const perform = useMemo<Perform>(() => {
    const key = performKeyOn(keying);
    return async (job, ctx) => {
      if (!job.compact || job.kind !== 'write') return key(job, ctx);
      const bridge = keying.compactBridge();
      if (!bridge) return { type: 'unavailable' };
      const allowed = await new Promise<boolean>((resolve) => {
        const cancel = () => {
          setAccept(null);
          resolve(false);
        };
        if (ctx.signal.aborted) return cancel();
        ctx.signal.addEventListener('abort', cancel, { once: true });
        setAccept(() => () => {
          ctx.signal.removeEventListener('abort', cancel);
          setAccept(null);
          resolve(true);
        });
      });
      return allowed ? performCompact(bridge)(job, ctx) : { type: 'cancelled' };
    };
  }, [keying]);
  const currentTagJob: ScanApi['tagJobs']['currentTagJob'] = async (call) => {
    const result = await o.api.tagJobs.currentTagJob(call);
    // A Test write can arrive before its signed image. Leave it pending until the issuer rings again.
    if (o.session.scanner?.mode === 'test' && result.job?.kind === 'write' && !result.job.compact)
      return { job: null };
    return result;
  };
  const handle = useTagJob({
    // The lazy client exposes methods through property reads, not enumerable keys.
    api: new Proxy(o.api.tagJobs, {
      get: (target, key) => (key === 'currentTagJob' ? currentTagJob : Reflect.get(target, key)),
    }),
    enabled: isStaffDeviceRole(o.session.scanner?.deviceRole) && keying.shell,
    busy: o.busy,
    bridge: keying.view,
    connect: o.hub.connect,
    socketUp: o.hub.up,
    toFail: (e) => toFail(e, 'scanner'),
    perform,
    ...(o.onClosed ? { onClosed: o.onClosed } : {}),
  });
  const view =
    handle.state.job?.kind === 'key' || handle.state.job?.compact ? keyView(handle.state) : null;
  const shown = view !== null;
  return {
    keying: shown && view.tone !== 'done',
    handle,
    card: shown ? <KeyOverlay state={handle.state} on={handle} accept={accept} /> : null,
  };
}
