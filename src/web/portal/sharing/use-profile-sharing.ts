import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { sessionQuery } from '../../lib/session.ts';

type Notice = typeof ProfileSharingReviewSchema._output;
type View =
  | { state: 'loading' }
  | { state: 'failed'; error: unknown }
  | { state: 'ready'; items: ProfileSharingItem[]; nextCursor: string | null };
const path = '/api/v1/me/profile/sharing';

export function useProfileSharing(userId: string, passId?: string) {
  const client = useQueryClient();
  const [view, setView] = useState<View>({ state: 'loading' });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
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
        if (!run.signal.aborted && current())
          setView((old) => ({
            state: 'ready',
            items: cursor && old.state === 'ready' ? [...old.items, ...page.items] : page.items,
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
  async function review(id: string, redeemedPass?: string) {
    if (!current()) return;
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    setNotice(null);
    setBusy(true);
    try {
      const value = await api.get(`${path}/${encodeURIComponent(id)}`, ProfileSharingReviewSchema, {
        headers: { 'x-passbook-account': userId },
        signal: run.signal,
        timeoutMs: PAGE_FETCH_TIMEOUT_MS,
      });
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
  return { view, notice, busy, current, refresh, review, decide, updateSample, close };
}
