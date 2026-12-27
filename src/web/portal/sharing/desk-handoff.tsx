import { useEffect, useRef, useState } from 'react';
import {
  DeskAuthorizeResultSchema,
  DeskPreviewResultSchema,
  ProfileResetPreviewSchema,
  ProfileResetReceiptSchema,
} from '@/shared/contracts/scan-profile-desk.ts';
import { api } from '../../lib/api.ts';
import { runFresh } from '../../lib/step-up.ts';
import { Button, FormField, Input, toast } from '../../ui/index.ts';

type Preview = typeof DeskPreviewResultSchema._output;
export function DeskHandoff({
  requestId,
  userId,
  current,
  noticeDigest,
  initialLocator,
  resetPending,
  onUsed,
}: {
  requestId: string;
  userId: string;
  current: () => boolean;
  noticeDigest: string;
  initialLocator?: string | undefined;
  resetPending?: boolean | undefined;
  onUsed?: (() => void) | undefined;
}) {
  const [locator, setLocator] = useState(initialLocator ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [reset, setReset] = useState<typeof ProfileResetPreviewSchema._output | null>(null);
  const [accepted, setAccepted] = useState(false);
  const resetKey = useRef(crypto.randomUUID());
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const path = `/api/v1/me/profile/sharing/${encodeURIComponent(requestId)}`;
  async function review() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const result = await api.post(
        `${path}/desk-preview`,
        DeskPreviewResultSchema,
        { locator },
        {
          headers: { 'x-passbook-account': userId },
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted && current()) setPreview(result);
    } catch (error) {
      if (!controller.signal.aborted && current()) toast.error(error, 'Could not find desk');
    } finally {
      if (!controller.signal.aborted && current()) setBusy(false);
    }
  }
  function authorize() {
    if (!preview || preview.noticeDigest !== noticeDigest) return;
    void runFresh(
      async () => {
        if (!current()) return;
        setBusy(true);
        try {
          await api.post(
            `${path}/desk-authorize`,
            DeskAuthorizeResultSchema,
            {
              locator,
              challengeId: preview.challengeId,
              expectedRevision: preview.requestRevision,
              noticeDigest: preview.noticeDigest,
            },
            { headers: { 'x-passbook-account': userId } },
          );
          if (current()) {
            setDone(true);
            onUsed?.();
            setLocator('');
            setPreview(null);
          }
        } catch (error) {
          if (current()) toast.error(error, 'Could not confirm desk');
        } finally {
          if (current()) setBusy(false);
        }
      },
      { label: 'Confirm desk' },
    );
  }
  async function reviewReset() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const value = await api.get(`${path}/desk-reset`, ProfileResetPreviewSchema, {
        headers: { 'x-passbook-account': userId },
        signal: controller.signal,
      });
      if (!controller.signal.aborted && current()) setReset(value);
    } catch (error) {
      if (!controller.signal.aborted && current()) toast.error(error, 'No new request yet');
    } finally {
      if (!controller.signal.aborted && current()) setBusy(false);
    }
  }
  function allowReset() {
    if (!reset || reset.noticeDigest !== noticeDigest) return;
    void runFresh(
      async () => {
        if (!current()) return;
        setBusy(true);
        try {
          await api.post(
            `${path}/desk-reset`,
            ProfileResetReceiptSchema,
            {
              invitationId: reset.invitationId,
              expectedRevision: reset.revision,
              noticeDigest: reset.noticeDigest,
            },
            { headers: { 'x-passbook-account': userId, 'idempotency-key': resetKey.current } },
          );
          if (current()) {
            setAccepted(true);
            setReset(null);
          }
        } catch (error) {
          if (current()) toast.error(error, 'Could not allow sharing');
        } finally {
          if (current()) setBusy(false);
        }
      },
      { label: 'Allow sharing for this visit' },
    );
  }
  if (done || resetPending)
    return (
      <div className="mt-4 space-y-2">
        <p className="text-sm" role="status">
          {accepted ? 'Continue with staff' : resetPending ? 'Request ready' : 'Desk confirmed'}
        </p>
        {!accepted && !reset ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reviewReset()}>
            Check for request
          </Button>
        ) : null}
        {reset && reset.noticeDigest !== noticeDigest ? (
          <p className="text-sm">Request changed. Close and review again.</p>
        ) : null}
        {reset && reset.noticeDigest === noticeDigest ? (
          <Button
            size="sm"
            disabled={
              busy ||
              reset.fields.some(
                (f) =>
                  !f.available ||
                  !f.assurance ||
                  { self: 0, endpoint: 1, verified: 2 }[f.assurance] <
                    { self: 0, endpoint: 1, verified: 2 }[reset.policy.assurance],
              )
            }
            onClick={allowReset}
          >
            Allow for this visit
          </Button>
        ) : null}
      </div>
    );
  return (
    <div className="mt-4 space-y-2">
      {!locator ? <p className="text-sm font-medium">Please see the desk.</p> : null}
      <FormField label="Desk code">
        {(field) => (
          <Input
            {...field}
            value={locator}
            autoComplete="off"
            disabled={busy}
            onChange={(e) => {
              setLocator(e.target.value.trim());
              setPreview(null);
            }}
          />
        )}
      </FormField>
      {preview ? (
        <>
          <p className="text-sm">
            {preview.site} · {preview.device}
          </p>
          {preview.noticeDigest === noticeDigest ? (
            <Button size="sm" disabled={busy} onClick={authorize}>
              Confirm desk
            </Button>
          ) : (
            <p className="text-sm">Request changed. Close and review again.</p>
          )}
        </>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy || locator.length !== 43}
          onClick={() => void runFresh(review, { label: 'Review desk' })}
        >
          Review desk
        </Button>
      )}
    </div>
  );
}
