import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  type CorrectionReceipt,
  CorrectionReceiptSchema,
  CurrentCorrectionSchema,
} from '@/shared/contracts/person-corrections.ts';
import { BirthDateSchema } from '@/shared/contracts/person-details.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { isApiError } from '../../lib/errors.ts';
import { formatCalendarDate, formatDateTime } from '../../lib/format.ts';
import {
  Button,
  ConfirmDialog,
  CopyButton,
  Dialog,
  DialogContent,
  FormDialog,
  FormField,
  Input,
  ListRow,
  ListRows,
  QueryFailed,
  SkeletonRows,
  toast,
  useFormErrors,
} from '../../ui/index.ts';

const path = '/api/v1/me/profile/corrections';
const states = {
  pending: 'Pending review',
  disputed: 'Second review',
  expired: 'Expired',
  cancelled: 'Withdrawn',
  rejected: 'Declined',
  approved: 'Approved',
};
interface EditProps {
  close: () => void;
  remove: ReactNode;
  save: (date: string) => Promise<void>;
  correction?: CorrectionReceipt | null;
}

export function DateForm({ close, save, remove, correction }: EditProps) {
  const [draft, set] = useState('');
  const [confirm, ask] = useState(false);
  const initial = correction === undefined;
  const valid =
    BirthDateSchema.safeParse(draft).success && draft <= new Date().toISOString().slice(0, 10);
  const check = useFormErrors(valid ? {} : { birthDate: 'Enter a valid date of birth.' });
  const back = (open: boolean) => {
    if (!open) close();
  };
  if (confirm)
    return (
      <ConfirmDialog
        open
        title={`Set ${formatCalendarDate(draft)} as your date of birth?`}
        description="An administrator must verify any correction."
        confirmLabel="Set date of birth"
        onOpenChange={(open) => {
          if (!open) ask(false);
        }}
        onConfirm={async () => {
          await save(draft);
          close();
        }}
      />
    );
  return (
    <FormDialog
      open
      title={initial ? 'Add date of birth' : 'Correct date of birth'}
      onOpenChange={back}
      extra={remove}
      submitLabel={initial ? 'Review date' : 'Request correction'}
      dirty={!!draft}
      check={check}
      onSubmit={async () => {
        if (!valid) return;
        if (initial) ask(true);
        else await save(draft);
      }}
    >
      {({ errors, clear }) => (
        <>
          {correction ? (
            <ListRows label="Latest request">
              <ListRow
                title={states[correction.state]}
                meta={formatDateTime(correction.createdAt)}
              />
            </ListRows>
          ) : null}
          <FormField
            label={initial ? 'Date of birth' : 'Correct date of birth'}
            error={check.errors.birthDate ?? errors.birthDate}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                value={draft}
                autoComplete="off"
                onChange={(e) => {
                  set(e.target.value);
                  clear('birthDate');
                }}
              />
            )}
          </FormField>
        </>
      )}
    </FormDialog>
  );
}

interface Props {
  userId: string;
  etag: string;
  close: () => void;
  current: () => boolean;
  refresh: () => Promise<void>;
  remove: ReactNode;
}

export function DateCorrection({ userId, etag, close, current, refresh, remove }: Props) {
  const [item, set] = useState<CorrectionReceipt | null>();
  const [error, fail] = useState<unknown>();
  const [withdraw, ask] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const retry = useRef<{ date: string; key: string } | null>(null);
  const load = useCallback(async () => {
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    fail(undefined);
    try {
      const response = await api.get(path, CurrentCorrectionSchema, {
        signal: run.signal,
        headers: { 'x-passbook-account': userId },
        timeoutMs: PAGE_FETCH_TIMEOUT_MS,
      });
      if (!run.signal.aborted && current()) set(response.request);
    } catch (e) {
      if (!run.signal.aborted && current()) fail(e);
    }
  }, [current, userId]);
  useEffect(() => {
    void load();
    return () => {
      pending.current?.abort();
      retry.current = null;
    };
  }, [load]);
  const headers = { 'x-passbook-account': userId };
  const inReview = item?.state === 'pending' || item?.state === 'disputed';
  async function submit(date: string) {
    if (!current()) return;
    if (retry.current?.date !== date) retry.current = { date, key: crypto.randomUUID() };
    try {
      const response = await api.post(
        path,
        CorrectionReceiptSchema,
        { birthDate: date },
        {
          headers: { ...headers, 'idempotency-key': retry.current.key },
          ifMatch: etag,
          timeoutMs: PAGE_FETCH_TIMEOUT_MS,
        },
      );
      retry.current = null;
      if (current()) set(response);
    } catch (error) {
      if (!current()) return;
      if (!isApiError(error) || error.status !== 412) throw error;
      toast.error(error, 'Your details changed. Review them and try again.');
      close();
      await refresh();
    }
  }
  if (item !== undefined && !inReview)
    return <DateForm close={close} save={submit} remove={remove} correction={item} />;
  if (item?.state === 'pending' && withdraw)
    return (
      <ConfirmDialog
        open
        destructive
        title="Withdraw correction?"
        confirmLabel="Withdraw request"
        onOpenChange={(open) => {
          if (!open) ask(false);
        }}
        onConfirm={async () => {
          if (!current()) return;
          await api.post(
            `${path}/${encodeURIComponent(item.caseId)}/cancel`,
            CorrectionReceiptSchema,
            {},
            {
              headers,
              timeoutMs: PAGE_FETCH_TIMEOUT_MS,
            },
          );
          if (current()) {
            toast.success('Request withdrawn');
            close();
          }
        }}
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent title="Date correction">
        {item ? (
          <div className="grid gap-3">
            <ListRows label="Correction request">
              <ListRow
                title={states[item.state]}
                meta={`Expires ${formatDateTime(item.expiresAt)}`}
              />
              <ListRow
                title="Case number"
                meta={<span className="break-all">{item.caseId}</span>}
                trailing={<CopyButton value={item.caseId} label="Copy case number" />}
              />
            </ListRows>
            {item.state === 'pending' ? (
              <Button variant="outline" onClick={() => ask(true)}>
                Withdraw request
              </Button>
            ) : null}
          </div>
        ) : error ? (
          <QueryFailed subject="Correction request" error={error} onRetry={load} compact />
        ) : (
          <SkeletonRows rows={2} label="Loading correction" />
        )}
      </DialogContent>
    </Dialog>
  );
}
