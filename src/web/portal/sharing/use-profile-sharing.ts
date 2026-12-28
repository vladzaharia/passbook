import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DelegationAction } from '@/shared/contracts/person-delegations.ts';
import {
  type ProfileDecisionInput,
  ProfileDecisionNoticeSchema,
  ProfileDecisionReceiptSchema,
} from '@/shared/contracts/profile-decision.ts';
import {
  type ProfileSharingItem,
  ProfileSharingListSchema,
  ProfileSharingReviewSchema,
} from '@/shared/contracts/profile-sharing-inbox.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { isApiError } from '../../lib/errors.ts';
import { sessionQuery } from '../../lib/session.ts';
import { toast } from '../../ui/index.ts';
import { mergeReceiptPage, useReceiptSelection } from './use-receipt-selection.ts';

type Notice = typeof ProfileSharingReviewSchema._output;
export type View =
  | { state: 'loading' }
  | { state: 'failed'; error: unknown }
  | { state: 'ready'; items: ProfileSharingItem[]; nextCursor: string | null };
const path = '/api/v1/me/profile/sharing';
export function useProfileSharing(userId: string, passId?: string, atAddition = false) {
  const client = useQueryClient();
  const [view, setView] = useState<View>({ state: 'loading' });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const active = useRef(false);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const current = useCallback(() => {
    const value = client.getQueryData(sessionQuery.queryKey);
    return (
      active.current &&
      value?.authenticated === true &&
      value.user.id === userId &&
      value.amr === 'oidc'
    );
  }, [client, userId]);
  const refresh = useCallback(
    async (cursor?: string) => {
      if (!current()) return;
      pending.current?.abort();
      const run = new AbortController();
      pending.current = run;
      if (!cursor) {
        setBusy(false);
        setNotice(null);
        setView({ state: 'loading' });
      }
      try {
        const page = await api.get(path, ProfileSharingListSchema, {
          query: { ...(passId ? { passId } : {}), ...(cursor ? { cursor } : {}) },
          headers: { 'x-passbook-account': userId },
          signal: run.signal,
          timeoutMs: PAGE_FETCH_TIMEOUT_MS,
        });
        if (passId && page.items.some((item) => item.passId !== passId))
          throw new Error('Different pass');
        if (!run.signal.aborted && current())
          setView((old) => ({
            state: 'ready',
            items: mergeReceiptPage(old, page.items, !!cursor),
            nextCursor: page.nextCursor,
          }));
      } catch (error) {
        if (!run.signal.aborted && current()) setView({ state: 'failed', error });
      }
    },
    [current, passId, userId],
  );
  useEffect(() => {
    active.current = true;
    void refresh();
    return () => {
      active.current = false;
      pending.current?.abort();
      retry.current = null;
    };
  }, [refresh]);
  const review = useCallback(
    async (id: string, redeemedPass?: string) => {
      if (!current()) return;
      pending.current?.abort();
      const run = new AbortController();
      pending.current = run;
      setNotice(null);
      setBusy(true);
      try {
        const value = await api.get(
          `${path}/${encodeURIComponent(id)}`,
          ProfileSharingReviewSchema,
          {
            headers: { 'x-passbook-account': userId },
            signal: run.signal,
            timeoutMs: PAGE_FETCH_TIMEOUT_MS,
          },
        );
        if (!run.signal.aborted && current()) {
          retry.current = null;
          const selected =
            view.state === 'ready' ? view.items.find((item) => item.requestId === id) : undefined;
          if (
            value.requestId !== id ||
            ('delegation' in value
              ? redeemedPass
                ? value.passId !== redeemedPass
                : selected?.delegation !== 'preview' || value.passId !== selected.passId
              : redeemedPass || selected?.delegation)
          )
            throw new Error('Different sharing request');
          setNotice(value);
        }
      } catch (error) {
        if (
          !run.signal.aborted &&
          current() &&
          view.state === 'ready' &&
          (redeemedPass || view.items.some((item) => item.requestId === id && item.delegation))
        )
          await refresh();
        throw error;
      } finally {
        if (!run.signal.aborted && current()) setBusy(false);
      }
    },
    [current, userId, view, refresh],
  );
  useEffect(() => {
    setStatusUnavailable(false);
    if (busy || !notice || 'delegation' in notice || notice.sample?.projection !== 'pending')
      return;
    const run = new AbortController();
    let timer: number;
    let remaining = 5;
    const check = async () => {
      if (run.signal.aborted || !current()) return;
      if (document.hidden || !navigator.onLine) return stop();
      try {
        const next = await api.get(
          `${path}/${encodeURIComponent(notice.requestId)}`,
          ProfileSharingReviewSchema,
          {
            headers: { 'x-passbook-account': userId },
            timeoutMs: PAGE_FETCH_TIMEOUT_MS,
            signal: run.signal,
          },
        );
        if (run.signal.aborted || !current()) return;
        if (
          'delegation' in next ||
          next.requestId !== notice.requestId ||
          next.revision !== notice.revision ||
          next.noticeDigest !== notice.noticeDigest ||
          next.state !== notice.state ||
          next.sample?.revision !== notice.sample?.revision
        ) {
          await refresh();
          return;
        }
        if (next.sample?.projection !== 'pending') {
          setNotice((value) => (value === notice ? next : value));
          return;
        }
        if (--remaining > 0) timer = window.setTimeout(check, 1000);
        else setStatusUnavailable(true);
      } catch {
        if (!run.signal.aborted && current()) setStatusUnavailable(true);
      }
    };
    const stop = () => {
      run.abort();
      window.clearTimeout(timer);
      setStatusUnavailable(true);
    };
    const hide = () => {
      if (document.hidden) stop();
    };
    timer = window.setTimeout(check, 1000);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('offline', stop);
    window.addEventListener('pagehide', stop);
    return () => {
      run.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('offline', stop);
      window.removeEventListener('pagehide', stop);
    };
  }, [busy, notice, current, refresh, userId]);
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (id: string) => {
    setOpening(id);
    try {
      await review(id);
    } catch (error) {
      if (current()) toast.error(error, 'Could not load sharing');
    } finally {
      if (current()) setOpening(null);
    }
  };
  async function redeemed(requestId: string, scopedPass: string, action: DelegationAction) {
    if (action === 'list') return refresh();
    // A preview is separate from a listing. A direct review stays within the redeemed request.
    try {
      await review(requestId, scopedPass);
    } catch (error) {
      if (!isApiError(error) || error.status !== 404 || action === 'preview') throw error;
      if (current()) toast.success('Invitation accepted');
    }
  }
  async function decide(operation: ProfileDecisionInput['operation']) {
    if (!notice || !current()) return;
    const delegated = 'delegation' in notice;
    const proof = delegated ? notice.decision : notice;
    const choice = delegated
      ? notice.decision?.actions.find((a) => a.operation === operation)
      : null;
    if (!proof || (delegated && !choice)) return;
    const body = {
      operation,
      ...(choice ? { delegationId: choice.delegationId } : {}),
      expectedRevision: proof.revision,
      noticeDigest: proof.noticeDigest,
    };
    const identity = JSON.stringify([notice.requestId, body]);
    if (retry.current?.body !== identity)
      retry.current = { body: identity, key: crypto.randomUUID() };
    setBusy(true);
    try {
      await api.post(
        `${path}/${encodeURIComponent(notice.requestId)}`,
        ProfileDecisionReceiptSchema,
        body,
        {
          headers: { 'x-passbook-account': userId, 'idempotency-key': retry.current.key },
          timeoutMs: PAGE_FETCH_TIMEOUT_MS,
        },
      );
      if (!current()) return;
      retry.current = null;
      setNotice(null);
      await refresh();
    } catch (error) {
      if (current() && delegated) {
        setNotice(null);
        await refresh();
      }
      throw error;
    } finally {
      if (current()) setBusy(false);
    }
  }
  async function updateSample() {
    if (!notice || 'delegation' in notice || !notice.sample || !current()) return;
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    setBusy(true);
    try {
      const next = await api.post(
        `${path}/${encodeURIComponent(notice.requestId)}/sample`,
        ProfileDecisionNoticeSchema,
        {
          expectedUserId: userId,
          expectedRevision: notice.revision,
          sampleRevision: notice.sample.revision,
        },
        {
          headers: { 'x-passbook-account': userId },
          signal: run.signal,
          timeoutMs: PAGE_FETCH_TIMEOUT_MS,
        },
      );
      if (current() && !run.signal.aborted && next.requestId === notice.requestId) {
        retry.current = null;
        setNotice((value) => (value === notice ? next : value));
      }
    } finally {
      if (current() && !run.signal.aborted) setBusy(false);
    }
  }
  function close() {
    pending.current?.abort();
    setBusy(false);
    setNotice(null);
  }
  const { selectReceipt, cancelReceipt } = useReceiptSelection(view, setView, current, open);
  const initial = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!atAddition || !passId || initial.current || view.state !== 'ready') return;
    initial.current = true;
    const questions = view.items.filter(
      (item) =>
        !item.delegation &&
        item.passId === passId &&
        item.state === 'pending' &&
        item.askAt === 'when_added',
    );
    if (!questions.length) return;
    list.current?.focus();
    if (questions.length === 1 && questions[0]) {
      void review(questions[0].requestId).catch((error: unknown) => {
        if (current()) toast.error(error, 'Could not load sharing');
      });
    }
  }, [atAddition, passId, view, current, review]);
  return {
    view,
    notice,
    busy,
    current,
    refresh,
    open,
    opening,
    decide,
    updateSample,
    statusUnavailable,
    close,
    list,
    redeemed,
    selectReceipt,
    cancelReceipt,
  };
}
