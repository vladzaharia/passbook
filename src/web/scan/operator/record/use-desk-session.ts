import { useLayoutEffect, useRef } from 'react';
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
  const pending = useRef<(() => Promise<void>) | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    return () => {
      controller.abort();
      const cancel = pending.current;
      pending.current = null;
      // The server's short lease also closes an abandoned case when the device goes offline.
      if (cancel) void cancel().catch(() => logNativeCode('scan.profile_desk_cancel_failed'));
    };
  }, []);
  function watch(current: Current, signal: AbortSignal) {
    const key = scanId();
    const revoke = () => close(api, current, key);
    if (signal.aborted) {
      void revoke().catch(() => logNativeCode('scan.profile_desk_cancel_failed'));
      return false;
    }
    pending.current = revoke;
    return true;
  }
  function finish(result: Result) {
    if (session.current.signal.aborted) return;
    pending.current = null;
    onFinish(result);
  }
  async function cancel() {
    const { signal } = session.current;
    await pending.current?.();
    if (!signal.aborted) finish({ step: 'cancel' });
  }
  return { session, watch, finish, cancel };
}
