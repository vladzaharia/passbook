import { useEffect, useRef, useState } from 'react';
import type { StaffProfileView } from '../../../../shared/contracts/scan-profile-view.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { scanId } from '../../platform/id.ts';

export type ReviewEnd = 'matched' | 'mismatch' | 'desk' | 'cancel';
type Display = Extract<StaffProfileView, { step: 'display' }>;
export interface ProfileReviewProps {
  api: Pick<ScanApi, 'profileView' | 'profileOutcome'>;
  attemptId: string;
  onFinish: (result: ReviewEnd) => void;
}

// The receipt and fields never enter scan history, shared UI state, the queue or the query cache.
export function useProfileReview({ api, attemptId, onFinish }: ProfileReviewProps) {
  const [display, show] = useState<Display | null>(null);
  const [previousName, showName] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const control = useRef<{
    name: () => void;
    end: (kind: 'matched' | 'mismatch' | 'cancel') => void;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let current: Display | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setTimeout> | undefined;
    let saving = false;
    let reading = false;
    function cleanup() {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(poll);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', cancel);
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
    async function refresh() {
      if (signal.aborted || saving) return;
      const result = await api.profileView(
        attemptId,
        current ? { operation: 'refresh', receiptId: current.receiptId } : { operation: 'open' },
        signal,
      );
      if (signal.aborted || saving) return;
      if (result.step === 'display') {
        const left = Math.min(15_000, result.expiresAt - Date.now());
        if (left <= 0 || (current && result.expiresAt !== current.expiresAt)) return invalid();
        if (!current) timer = setTimeout(invalid, left);
        current = result;
        showName(null);
        show(result);
      } else if (result.step !== 'unchanged' || !current) return invalid();
      poll = setTimeout(() => void refresh().catch(invalid), 1500);
    }
    async function history() {
      if (signal.aborted || saving || reading || !current?.nameChanged) return;
      reading = true;
      const receiptId = current.receiptId;
      const detail = await api.profileView(attemptId, { operation: 'history', receiptId }, signal);
      reading = false;
      if (signal.aborted || saving || current?.receiptId !== receiptId) return;
      if (
        detail.step !== 'history' ||
        detail.receiptId !== receiptId ||
        current.expiresAt <= Date.now()
      )
        return invalid();
      showName(detail.previousName);
    }
    async function submit(outcome: 'matched' | 'mismatch') {
      if (saving || signal.aborted) return;
      if (!current || current.expiresAt <= Date.now()) return invalid();
      saving = true;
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
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', cancel);
    control.current = {
      name: () => void history().catch(invalid),
      end: (kind) => (kind === 'cancel' ? cancel() : void submit(kind).catch(invalid)),
    };
    // Wait for the committed mount before consuming the single display.
    queueMicrotask(() => {
      if (!signal.aborted) {
        if (document.hidden) cancel();
        else void refresh().catch(invalid);
      }
    });
    return cleanup;
  }, [api, attemptId]);
  return { display, previousName, pending, control };
}
