import { useCallback, useEffect, useState } from 'react';
import type { ScanApi } from '../api/scan-api.ts';
import { dropPush, enablePush, type PushStatus, readPush } from './web-push.ts';

export interface PushControl {
  on: boolean;
  busy: boolean;
  denied: boolean;
  onToggle(on: boolean): void;
}

/** The menu's Help alerts switch; null while unknown or when push is off (hidden, not an error). */
export function usePush(api: ScanApi, enabled: boolean): PushControl | null {
  const [status, setStatus] = useState<PushStatus>({ kind: 'hidden' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    readPush(api).then(
      (next) => live && setStatus(next),
      () => live && setStatus({ kind: 'hidden' }),
    );
    return () => {
      live = false;
    };
  }, [api, enabled]);
  const onToggle = useCallback(
    (on: boolean) => {
      if (status.kind !== 'ready') return;
      const { publicKey } = status;
      setBusy(true);
      (on ? enablePush(api, publicKey) : dropPush(api).then(() => 'off' as const))
        .then(
          (result) =>
            setStatus(result === 'denied' ? { kind: 'denied' } : { kind: 'ready', on, publicKey }),
          () => setStatus({ kind: 'ready', on: false, publicKey }),
        )
        .finally(() => setBusy(false));
    },
    [api, status],
  );
  if (!enabled || status.kind === 'hidden') return null;
  return {
    on: status.kind === 'ready' && status.on,
    busy,
    denied: status.kind === 'denied',
    onToggle,
  };
}
