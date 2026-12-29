import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
type Invitation = typeof ProfileResetPreviewSchema._output & { attemptKey: string };
export function DeskHandoff({
  requestId,
  expectedRevision,
  userId,
  current,
  noticeDigest,
  initialLocator,
  resetPending,
  onUsed,
}: {
  requestId: string;
  expectedRevision: number;
  userId: string;
  current: () => boolean;
  noticeDigest: string;
  initialLocator?: string | undefined;
  resetPending?: boolean | undefined;
  onUsed?: (() => void) | undefined;
}) {
  const [locator, setLocator] = useState(initialLocator ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [reset, setReset] = useState<Invitation | null>(null);
  const [accepted, setAccepted] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);
  const deadline = preview?.expiresAt ?? reset?.expiresAt;
  useEffect(() => {
    if (deadline === undefined) return;
    const controller = pending.current;
    const timer = window.setTimeout(
      () => {
        if (controller?.signal.aborted) return;
        controller?.abort();
        setPreview(null);
        setReset(null);
        setExpired(true);
        setBusy(false);
      },
      Math.max(0, deadline - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [deadline]);
  const matches = (value: Preview) =>
    value.noticeDigest === noticeDigest && value.requestRevision === expectedRevision;
  const path = `/api/v1/me/profile/sharing/${encodeURIComponent(requestId)}`;
  async function review() {
    if (!mounted.current || !current()) return;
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
      if (!controller.signal.aborted && current()) {
        const live = result.expiresAt > Date.now();
        setExpired(!live);
        if (live) setPreview(result);
      }
    } catch (error) {
      if (!controller.signal.aborted && current()) toast.error(error, 'Could not find desk');
    } finally {
      if (!controller.signal.aborted && current()) setBusy(false);
    }
  }
  function authorize() {
    if (!preview || !matches(preview)) return;
    const controller = pending.current;
    void runFresh(
      async () => {
        if (!current() || !controller || controller.signal.aborted) return;
        if (preview.expiresAt <= Date.now()) {
          setExpired(true);
          setPreview(null);
          return;
        }
        setBusy(true);
        try {
          const result = await api.post(
            `${path}/desk-authorize`,
            DeskAuthorizeResultSchema,
            {
              locator,
              challengeId: preview.challengeId,
              expectedRevision: preview.requestRevision,
              noticeDigest: preview.noticeDigest,
            },
            { headers: { 'x-passbook-account': userId }, signal: controller.signal },
          );
          if (!controller.signal.aborted && current()) {
            if (result.expiresAt !== preview.expiresAt || result.expiresAt <= Date.now()) {
              setPreview(null);
              setExpired(true);
              return;
            }
            setDone(true);
            onUsed?.();
            setLocator('');
            setPreview(null);
          }
        } catch (error) {
          if (!controller.signal.aborted && current()) toast.error(error, 'Could not confirm desk');
        } finally {
          if (!controller.signal.aborted && current()) setBusy(false);
        }
      },
      { label: 'Confirm desk' },
    );
  }
  async function reviewReset() {
    if (!mounted.current || !current()) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const value = await api.get(`${path}/desk-reset`, ProfileResetPreviewSchema, {
        headers: { 'x-passbook-account': userId },
        signal: controller.signal,
      });
      if (!controller.signal.aborted && current()) {
        const live = value.expiresAt > Date.now();
        setExpired(!live);
        if (live) setReset({ ...value, attemptKey: crypto.randomUUID() });
      }
    } catch (error) {
      if (!controller.signal.aborted && current()) toast.error(error, 'No new request yet');
    } finally {
      if (!controller.signal.aborted && current()) setBusy(false);
    }
  }
  function allowReset() {
    if (!reset || reset.noticeDigest !== noticeDigest || reset.revision !== expectedRevision)
      return;
    const controller = pending.current;
    void runFresh(
      async () => {
        if (!mounted.current || !current() || !controller || controller.signal.aborted) return;
        if (reset.expiresAt <= Date.now()) {
          setExpired(true);
          setReset(null);
          return;
        }
        setBusy(true);
        try {
          const result = await api.post(
            `${path}/desk-reset`,
            ProfileResetReceiptSchema,
            {
              invitationId: reset.invitationId,
              expectedRevision: reset.revision,
              noticeDigest: reset.noticeDigest,
            },
            {
              headers: { 'x-passbook-account': userId, 'idempotency-key': reset.attemptKey },
              signal: controller.signal,
            },
          );
          if (!controller.signal.aborted && current()) {
            if (Math.min(result.expiresAt, reset.expiresAt) <= Date.now()) setExpired(true);
            else setAccepted(true);
            setReset(null);
          }
        } catch (error) {
          if (!controller.signal.aborted && current())
            toast.error(error, 'Could not allow sharing');
        } finally {
          if (!controller.signal.aborted && current()) setBusy(false);
        }
      },
      { label: 'Allow sharing for this visit' },
    );
  }
  if (done || resetPending)
    return (
      <div className="mt-4 space-y-2">
        <p className="text-sm" role="status">
          {expired
            ? 'Desk request expired.'
            : accepted
              ? 'Continue with staff'
              : resetPending
                ? 'Request ready'
                : 'Desk confirmed'}
        </p>
        {!accepted && !reset ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reviewReset()}>
            Check for request
          </Button>
        ) : null}
        {reset && (reset.noticeDigest !== noticeDigest || reset.revision !== expectedRevision) ? (
          <p className="text-sm">Request changed. Close and review again.</p>
        ) : null}
        {reset && reset.noticeDigest === noticeDigest && reset.revision === expectedRevision ? (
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
              pending.current?.abort();
              setLocator(e.target.value.trim());
              setPreview(null);
              setExpired(false);
            }}
          />
        )}
      </FormField>
      {expired ? <p role="status">Desk request expired.</p> : null}
      {preview ? (
        <>
          <p className="text-sm">
            {preview.site} · {preview.device}
          </p>
          {matches(preview) ? (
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
          disabled={busy || expired || locator.length !== 43}
          onClick={() => void runFresh(review, { label: 'Review desk' })}
        >
          Review desk
        </Button>
      )}
    </div>
  );
}
