import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PortraitHistory } from '@/shared/contracts/person-portraits.ts';
import { formatDateTime } from '../../lib/format.ts';
import { sessionQuery } from '../../lib/session.ts';
import { runFresh } from '../../lib/step-up.ts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  ListRow,
  ListRows,
  QueryFailed,
  SkeletonRows,
  toast,
} from '../../ui/index.ts';
import { portraitImage, portraits, savePortrait } from './portrait-api.ts';

interface Props {
  editing: boolean;
  userId: string;
  etag: string;
  refresh: () => Promise<void>;
}

export function PortraitDetails(props: Props) {
  const { data: session } = useQuery(sessionQuery);
  if (!session?.authenticated || session.user.id !== props.userId || session.amr !== 'oidc')
    return null;
  return <PortraitSection key={`${props.userId}:${props.etag}`} {...props} />;
}

function PortraitSection(props: Props) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const client = useQueryClient();
  const current = useCallback(() => {
    const session = client.getQueryState(sessionQuery.queryKey)?.data;
    return (
      session?.authenticated === true && session.user.id === props.userId && session.amr === 'oidc'
    );
  }, [client, props.userId]);
  return (
    <>
      <ListRows label="Private portrait">
        <ListRow
          title="Portrait"
          trailing={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void runFresh(
                  () => {
                    if (current()) setOpen(true);
                  },
                  { label: 'Show portrait' },
                );
              }}
            >
              Show portrait
            </Button>
          }
        />
      </ListRows>
      {open ? (
        <Dialog open onOpenChange={(value) => setOpen(value)}>
          <DialogContent title="Portrait">
            <PortraitEditor {...props} current={current} close={close} />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function PortraitEditor({
  editing,
  userId,
  etag,
  refresh,
  close,
  current,
}: Props & { close: () => void; current: () => boolean }) {
  const [history, setHistory] = useState<PortraitHistory>();
  const [error, setError] = useState<unknown>();
  const [selection, setSelection] = useState<string>();
  const [action, setAction] = useState<File | null>();
  const pending = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const reload = useCallback(async () => {
    pending.current?.abort();
    const run = new AbortController();
    pending.current = run;
    setError(undefined);
    try {
      const history = await portraits(userId, run.signal);
      if (run.signal.aborted || !current()) return;
      if (history.etag !== etag) {
        close();
        await refresh();
        return;
      }
      setHistory(history);
    } catch (error) {
      if (!run.signal.aborted && current()) setError(error);
    }
  }, [userId, etag, current, refresh, close]);
  useEffect(() => {
    void reload();
    return () => pending.current?.abort();
  }, [reload]);
  async function save() {
    const run = pending.current;
    if (!run || action === undefined || !current()) return;
    await savePortrait(userId, etag, run.signal, action);
    if (run.signal.aborted || !current()) return;
    close();
    toast.success(action ? 'Portrait saved' : 'Portrait removed');
    await refresh();
  }
  if (error) return <QueryFailed subject="Portrait" error={error} compact onRetry={reload} />;
  if (!history) return <SkeletonRows label="Loading portrait" rows={2} />;
  const latest = history.items[0];
  const currentImage = latest?.operation === 'set' ? latest : undefined;
  const selected = selection ? history.items.find((item) => item.id === selection) : currentImage;
  return (
    <>
      {selected ? (
        <Photo key={selected.id} userId={userId} id={selected.id} current={current} />
      ) : null}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file && current()) setAction(file);
              }}
            />
            <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
              {currentImage ? 'Replace photo' : 'Add photo'}
            </Button>
          </>
        ) : null}
        {currentImage ? (
          <Button size="sm" variant="ghost" onClick={() => setAction(null)}>
            Remove photo
          </Button>
        ) : null}
      </div>
      {history.items.length ? (
        <ListRows label="Portrait history">
          {history.items.map((item, index) => (
            <ListRow
              key={item.id}
              title={item.operation === 'set' ? (index === 0 ? 'Current' : 'Previous') : 'Removed'}
              meta={`You · ${formatDateTime(item.changedAt)}`}
              trailing={
                item.operation === 'set' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={selected?.id === item.id}
                    onClick={() => setSelection(item.id)}
                  >
                    View
                  </Button>
                ) : undefined
              }
            />
          ))}
        </ListRows>
      ) : null}
      {action !== undefined ? (
        <ConfirmDialog
          open
          destructive={!action}
          onOpenChange={(value) => {
            if (!value) setAction(undefined);
          }}
          title={action ? 'Save this portrait?' : 'Remove portrait?'}
          confirmLabel={action ? 'Save photo' : 'Remove photo'}
          onConfirm={save}
        />
      ) : null}
    </>
  );
}

function Photo({ userId, id, current }: { userId: string; id: string; current: () => boolean }) {
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const run = new AbortController();
    let url: string | undefined;
    void portraitImage(userId, id, run.signal)
      .then((image) => {
        if (run.signal.aborted || !current()) return;
        url = URL.createObjectURL(image);
        setSrc(url);
      })
      .catch(() => {
        if (!run.signal.aborted && current()) setFailed(true);
      });
    return () => {
      run.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [userId, id, current]);
  return src ? (
    <img src={src} alt="Your portrait" className="mx-auto mb-3 size-32 rounded-lg object-contain" />
  ) : failed ? (
    <span>Photo unavailable</span>
  ) : (
    <SkeletonRows label="Loading photo" rows={1} />
  );
}
