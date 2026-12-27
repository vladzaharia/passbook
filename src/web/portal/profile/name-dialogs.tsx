import { useCallback, useEffect, useRef, useState } from 'react';
import { PreferredNameSchema, type ProfileHistory } from '@/shared/contracts/person-profile.ts';
import { formatDateTime } from '../../lib/format.ts';
import {
  Button,
  Dialog,
  DialogContent,
  FormDialog,
  FormField,
  Input,
  ListRow,
  ListRows,
  QueryFailed,
  SkeletonRows,
  useFormErrors,
} from '../../ui/index.ts';
import { nameHistory } from './use-private-profile.ts';

export function EditName({
  name,
  suggestion,
  close,
  save,
}: {
  name: string | null;
  suggestion: string | null;
  close: () => void;
  save: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(name ?? '');
  const parsed = PreferredNameSchema.safeParse(draft);
  const check = useFormErrors(parsed.success ? {} : { preferredName: 'Enter a name.' });
  const ask = PreferredNameSchema.safeParse(suggestion);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={name ? 'Edit preferred name' : 'Add preferred name'}
      submitLabel="Save name"
      dirty={draft !== (name ?? '')}
      check={check}
      onSubmit={async () => {
        if (!parsed.success) return;
        await save(parsed.data);
        close();
      }}
    >
      {({ errors, clear }) => (
        <>
          <FormField
            label="Preferred name"
            error={check.errors.preferredName ?? errors.preferredName}
          >
            {(props) => (
              <Input
                {...props}
                autoComplete="off"
                value={draft}
                maxLength={80}
                onChange={(event) => {
                  setDraft(event.target.value);
                  clear('preferredName');
                }}
              />
            )}
          </FormField>
          {!name && ask.success && draft !== ask.data ? (
            <Button variant="outline" className="max-w-full" onClick={() => setDraft(ask.data)}>
              <span className="truncate">Use {ask.data}</span>
            </Button>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}

export function NameHistory({ userId, close }: { userId: string; close: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent title="Preferred name history">
        <HistoryRows userId={userId} />
      </DialogContent>
    </Dialog>
  );
}

function HistoryRows({ userId }: { userId: string }) {
  const [history, setHistory] = useState<ProfileHistory>();
  const [error, setError] = useState<unknown>();
  const pending = useRef<AbortController | null>(null);
  const retry = useCallback(async () => {
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    setError(undefined);
    try {
      const data = await nameHistory(userId, run.signal);
      if (!run.signal.aborted) setHistory(data);
    } catch (cause) {
      if (!run.signal.aborted) setError(cause);
    }
  }, [userId]);
  useEffect(() => {
    void retry();
    return () => pending.current?.abort();
  }, [retry]);
  return error ? (
    <QueryFailed subject="Name history" error={error} compact onRetry={retry} />
  ) : history ? (
    <ListRows label="Name changes">
      {history.items.map((item, i) => (
        <ListRow
          key={item.revision}
          title={item.value ?? 'Removed'}
          meta={`${i === 0 ? 'Current · ' : ''}${formatDateTime(item.changedAt)}`}
        />
      ))}
    </ListRows>
  ) : (
    <SkeletonRows label="Loading names" rows={2} />
  );
}
