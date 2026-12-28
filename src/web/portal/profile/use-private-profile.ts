import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type EditProfile,
  type MyProfile,
  MyProfileSchema,
  ProfileHistorySchema,
  SavedProfileSchema,
} from '@/shared/contracts/person-profile.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { isApiError } from '../../lib/errors.ts';
import { sessionQuery } from '../../lib/session.ts';
import { toast } from '../../ui/index.ts';

const path = '/api/v1/me/profile';
type Read = { state: 'loading' } | { state: 'failed'; error: unknown } | MyProfile;

// Profile values stay in the open component. They do not enter the shared query cache,
// storage, navigation state, a persisted draft or a mutation retry queue.
export function usePrivateProfile(userId: string) {
  const client = useQueryClient();
  const [view, setView] = useState<Read>({ state: 'loading' });
  const pending = useRef<AbortController | null>(null);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const active = useRef(false);
  const current = useCallback(() => {
    const state = client.getQueryState(sessionQuery.queryKey);
    return (
      active.current &&
      state?.status === 'success' &&
      state.data?.authenticated === true &&
      state.data.user.id === userId &&
      (state.data.amr === 'oidc' || state.data.amr === 'magic_link')
    );
  }, [userId, client]);
  const refresh = useCallback(async () => {
    if (!current()) return;
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    setView({ state: 'loading' });
    try {
      const profile = await api.get(path, MyProfileSchema, {
        headers: { 'x-passbook-account': userId },
        signal: run.signal,
        timeoutMs: PAGE_FETCH_TIMEOUT_MS,
      });
      if (!run.signal.aborted && current()) setView(profile);
    } catch (error) {
      if (!run.signal.aborted && current()) setView({ state: 'failed', error });
    }
  }, [current, userId]);
  useEffect(() => {
    active.current = true;
    void refresh();
    return () => {
      active.current = false;
      pending.current?.abort();
      retry.current = null;
    };
  }, [refresh]);

  async function save(body: EditProfile) {
    if (view.state !== 'ready' || !current()) return;
    const same = JSON.stringify([view.etag, body]);
    if (retry.current?.body !== same) retry.current = { body: same, key: crypto.randomUUID() };
    try {
      await api.patch(path, SavedProfileSchema, body, {
        ifMatch: view.etag,
        headers: { 'idempotency-key': retry.current.key, 'x-passbook-account': userId },
        timeoutMs: PAGE_FETCH_TIMEOUT_MS,
      });
    } catch (error) {
      if (!current()) return;
      if (isApiError(error) && error.status === 412) {
        retry.current = null;
        toast.error(error, 'Your details changed. Review them and try again.');
        await refresh();
        return;
      }
      throw error;
    }
    retry.current = null;
    if (!current()) return;
    toast.success('Personal details updated');
    await refresh();
  }
  return { view, refresh, save, current };
}

export function nameHistory(userId: string, signal: AbortSignal) {
  return api.get(`${path}/history`, ProfileHistorySchema, {
    query: { field: 'preferred_name' },
    headers: { 'x-passbook-account': userId },
    signal,
    timeoutMs: PAGE_FETCH_TIMEOUT_MS,
  });
}
