import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { ProfileExportSchema, ProfilePrivacySchema } from '@/shared/contracts/profile-privacy.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { saveBlob } from '../../lib/save-file.ts';
import { sessionQuery, useSession } from '../../lib/session.ts';
import { runFresh } from '../../lib/step-up.ts';
import { Button, ConfirmDialog, ListRow, ListRows, toast } from '../../ui/index.ts';

const path = '/api/v1/me/data-requests/profile';
type Privacy = z.infer<typeof ProfilePrivacySchema>;
type Action = 'suspended' | 'erased';
const labels: Record<Action, string> = { suspended: 'Suspend profile', erased: 'Erase profile' };

export function ProfilePrivacyActions() {
  const { authed } = useSession();
  return authed?.amr === 'oidc' ? <Actions key={authed.user.id} userId={authed.user.id} /> : null;
}

function Actions({ userId }: { userId: string }) {
  const client = useQueryClient();
  const [privacy, setPrivacy] = useState<Privacy>();
  const [action, setAction] = useState<Action>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const headers = { 'x-passbook-account': userId };
  useEffect(() => {
    const run = new AbortController();
    pending.current = run;
    return () => run.abort();
  }, []);
  const current = () => {
    const state = client.getQueryState(sessionQuery.queryKey);
    return pending.current &&
      !pending.current.signal.aborted &&
      state?.status === 'success' &&
      state.data?.authenticated &&
      state.data.amr === 'oidc' &&
      state.data.user.id === userId
      ? pending.current.signal
      : null;
  };
  async function open() {
    const signal = current();
    if (!signal) return;
    setBusy(true);
    try {
      const next = await api.get(path, ProfilePrivacySchema, { headers, signal });
      if (current()) setPrivacy(next);
    } catch (error) {
      if (current()) toast.error(error, 'Could not load profile privacy.');
    } finally {
      if (current()) setBusy(false);
    }
  }
  async function download() {
    const signal = current();
    if (!signal || privacy?.status !== 'active') return;
    setBusy(true);
    try {
      const result = await api.get(`${path}/export`, ProfileExportSchema, {
        headers,
        signal,
        timeoutMs: PAGE_FETCH_TIMEOUT_MS,
      });
      if (current() && result.profile.etag === privacy.etag)
        saveBlob(
          new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
          'profile.json',
        );
      else if (current()) throw new Error('Review profile privacy again.');
    } catch (error) {
      if (current()) toast.error(error, 'Could not export your profile.');
    } finally {
      if (current()) setBusy(false);
    }
  }
  function requestAction(next: Action) {
    void runFresh(
      () => {
        if (current()) setAction(next);
      },
      { label: labels[next] },
    );
  }
  async function change() {
    const signal = current();
    if (!action || !privacy || !signal) return;
    const result = await api.post(
      path,
      ProfilePrivacySchema,
      { status: action, expectedUserId: userId },
      {
        headers: { ...headers, 'if-match': privacy.etag },
        signal,
      },
    );
    if (!current()) return;
    setPrivacy(result);
    setAction(undefined);
    // Profile fields, portraits and private sharing are held in separate Account components.
    location.reload();
  }
  return (
    <div className="mt-3 min-w-0">
      <ListRows label="Profile privacy">
        <ListRow
          title="Personal profile"
          meta={
            privacy?.status === 'erased'
              ? 'Erased'
              : privacy?.status === 'suspended'
                ? 'Suspended'
                : undefined
          }
          trailing={
            privacy ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setPrivacy(undefined)}
              >
                Hide
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void runFresh(open, { label: 'Review profile privacy' })}
              >
                Manage profile
              </Button>
            )
          }
        />
      </ListRows>
      {privacy && privacy.status !== 'erased' ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {privacy.status === 'active' ? (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void runFresh(download, { label: 'Export profile' })}
              >
                Export profile
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => requestAction('suspended')}
              >
                Suspend profile
              </Button>
            </>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => requestAction('erased')}
          >
            Erase profile
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={!!action}
        onOpenChange={(open) => !open && setAction(undefined)}
        destructive
        title={
          action === 'erased'
            ? 'Erase your personal profile permanently?'
            : 'Suspend your personal profile?'
        }
        confirmLabel={action ? labels[action] : ''}
        onConfirm={change}
      />
    </div>
  );
}
