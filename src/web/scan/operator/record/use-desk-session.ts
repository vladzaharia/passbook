import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ScanApi } from '../../api/scan-api.ts';
import { scanId } from '../../platform/id.ts';
import { logNativeCode } from '../../platform/native-shell-log.ts';

type Current =
  | { challengeId: string }
  | { caseId: string; presentationId: string; revision: number }
  | { invitationId: string };
type Result = { step: 'continue'; continuation: string } | { step: 'cancel' };

async function close(api: ScanApi, current: Current, idempotencyKey: string) {
  if ('caseId' in current) {
    const { caseId, presentationId, revision: expectedRevision } = current;
    await api.cancelProfileDesk({ caseId, presentationId, expectedRevision, idempotencyKey });
  } else if ('invitationId' in current) {
    await api.cancelProfileReset({ invitationId: current.invitationId }, {});
  } else {
    await api.cancelProfileDeskChallenge({ challengeId: current.challengeId, idempotencyKey });
  }
}

/** The desk can disappear through Back, device lock or loss of staff authority. */
export function useDeskSession(api: ScanApi, onFinish: (result: Result) => void) {
  const session = useRef<AbortController>(new AbortController());
  const pending = useRef<{ revoke: () => Promise<void>; expiresAt: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [closed, setClosed] = useState(false);
  const ended = useRef(false);
  const notify = useRef(onFinish);
  notify.current = onFinish;

  const stop = useCallback((revoke: boolean) => {
    session.current.abort();
    clearTimeout(timer.current);
    const current = pending.current;
    pending.current = null;
    // The server's short lease also closes an abandoned case when the device goes offline.
    if (revoke && current)
      void current.revoke().catch(() => logNativeCode('scan.profile_desk_cancel_failed'));
  }, []);

  const complete = useCallback(
    (result: Result) => {
      if (session.current.signal.aborted) return;
      ended.current = true;
      stop(result.step === 'cancel');
      setClosed(true);
      notify.current(result);
    },
    [stop],
  );
  const expire = useCallback(() => complete({ step: 'cancel' }), [complete]);

  useLayoutEffect(() => {
    if (ended.current) return;
    session.current = new AbortController();
    const hide = () => {
      if (document.hidden) expire();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', expire);
    window.addEventListener('offline', expire);
    if (document.hidden || !navigator.onLine) expire();
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', expire);
      window.removeEventListener('offline', expire);
      stop(true);
    };
  }, [expire, stop]);

  function active() {
    if (pending.current && pending.current.expiresAt <= Date.now()) expire();
    return !session.current.signal.aborted;
  }

  function watch(current: Current, signal: AbortSignal, expiresAt: number) {
    const key = scanId();
    const revoke = () => close(api, current, key);
    if (signal.aborted || !active()) {
      void revoke().catch(() => logNativeCode('scan.profile_desk_cancel_failed'));
      return false;
    }
    clearTimeout(timer.current);
    pending.current = { revoke, expiresAt };
    if (!active()) return false;
    timer.current = setTimeout(expire, expiresAt - Date.now());
    return true;
  }
  function finish(result: Result) {
    if (active()) complete(result);
  }
  async function cancel() {
    const { signal } = session.current;
    await pending.current?.revoke();
    if (!signal.aborted) {
      pending.current = null;
      complete({ step: 'cancel' });
    }
  }
  return { session, active, closed, watch, finish, cancel };
}
