import { useLayoutEffect, useRef, useState } from 'react';
import type { StaffProfileView } from '../../../../shared/contracts/scan-profile-view.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { scanId } from '../../platform/id.ts';

export type ReviewEnd = 'matched' | 'mismatch' | 'desk' | 'cancel';
type Display = Extract<StaffProfileView, { step: 'display' }>;
export interface ProfileReviewProps {
  api: Pick<ScanApi, 'profileView' | 'profileOutcome'>;
  attemptId: string;
  optional?: true;
  onFinish: (result: ReviewEnd) => void;
}

// One read at a time. The delay starts after completion, so a slow reader cannot build a backlog.
const refreshDelayMs = 750;

// The receipt and fields never enter scan history, shared UI state, the queue or the query cache.
export function useProfileReview({ api, attemptId, optional, onFinish }: ProfileReviewProps) {
  const [display, show] = useState<Display | null>(null);
  const [previousName, showName] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const control = useRef<{
    name: () => void;
    end: (kind: 'matched' | 'mismatch' | 'cancel') => void;
  } | null>(null);
  const originalApi = useRef(api);
  useLayoutEffect(() => {
    const reads = new AbortController();
    const controller = new AbortController();
    const { signal } = controller;
    let current: Display | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setTimeout> | undefined;
    let saving = false;
    let reading = false;
    let refreshRequest: Promise<StaffProfileView> | null = null;
    function cleanup() {
      controller.abort();
      reads.abort();
      clearTimeout(timer);
      clearTimeout(poll);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('offline', cancel);
      control.current = null;
      current = null;
    }
    function end(kind: ReviewEnd) {
      if (signal.aborted) return;
      cleanup();
      show(null);
      showName(null);
      finish.current(kind);
    }
    function cancel() {
      end('cancel');
    }
    function visibility() {
      if (document.hidden) cancel();
    }
    function invalid() {
      end('desk');
    }
    function failedRead() {
      if (!saving) invalid();
    }
    function scheduleRefresh() {
      poll = setTimeout(() => void refresh().catch(failedRead), refreshDelayMs);
    }
    async function refresh() {
      if (signal.aborted || saving) return;
      refreshRequest = api.profileView(
        attemptId,
        current
          ? { operation: optional ? 'optional_refresh' : 'refresh', receiptId: current.receiptId }
          : { operation: optional ? 'optional' : 'open' },
        reads.signal,
      );
      const result = await refreshRequest;
      refreshRequest = null;
      if (signal.aborted || saving) return;
      if (result.step === 'display') {
        const left = Math.min(15_000, result.expiresAt - Date.now());
        if (left <= 0 || (current && (optional || result.expiresAt !== current.expiresAt)))
          return invalid();
        if (!current) timer = setTimeout(invalid, left);
        current = result;
        showName(null);
        show(result);
      } else if (result.step !== 'unchanged' || !current) return invalid();
      if (!reading) scheduleRefresh();
    }
    async function history() {
      if (signal.aborted || saving || reading || !current?.nameChanged) return;
      reading = true;
      const receiptId = current.receiptId;
      clearTimeout(poll);
      if (refreshRequest) await refreshRequest;
      if (signal.aborted || saving) return;
      if (current?.receiptId !== receiptId) {
        reading = false;
        return scheduleRefresh();
      }
      const detail = await api.profileView(
        attemptId,
        { operation: 'history', receiptId },
        reads.signal,
      );
      reading = false;
      if (signal.aborted || saving || current?.receiptId !== receiptId) return;
      if (
        detail.step !== 'history' ||
        detail.receiptId !== receiptId ||
        current.expiresAt <= Date.now()
      )
        return invalid();
      showName(detail.previousName);
      scheduleRefresh();
    }
    async function submit(outcome: 'matched' | 'mismatch') {
      if (saving || signal.aborted || optional) return;
      if (!current || current.expiresAt <= Date.now()) return invalid();
      saving = true;
      clearTimeout(poll);
      reads.abort();
      setPending(true);
      show(null);
      showName(null);
      const result = await api.profileOutcome(
        attemptId,
        { outcome, receiptId: current.receiptId, idempotencyKey: scanId() },
        signal,
      );
      end(result.step === 'recorded' ? outcome : 'desk');
    }
    if (originalApi.current !== api) {
      cancel();
      return;
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('offline', cancel);
    control.current = {
      name: () => void history().catch(failedRead),
      end: (kind) => (kind === 'cancel' ? cancel() : void submit(kind).catch(invalid)),
    };
    // Wait for the committed mount before consuming the single display.
    queueMicrotask(() => {
      if (!signal.aborted) {
        if (document.hidden) cancel();
        else void refresh().catch(failedRead);
      }
    });
    return cleanup;
  }, [api, attemptId, optional]);
  return { display, previousName, pending, control };
}
