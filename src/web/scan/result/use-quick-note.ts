import { useCallback, useRef, useState } from 'react';
import type { PassNoteSyncItem } from '../../../shared/contracts/scan-history.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { ApiError } from '../../lib/errors.ts';
import { toast } from '../../ui/toaster.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { scanId } from '../platform/id.ts';
import type { ScanRuntime } from '../platform/runtime.ts';

export type NoteTarget = PassNoteSyncItem['target'];

/** A note written on the open record: kept to show it at once, and to say it has not sent yet. */
export interface LocalNote {
  id: string;
  body: string;
  offline: boolean;
}

const queued = (error: unknown): boolean =>
  !(error instanceof ApiError) || error.status >= 500 || error.status === 429 || error.status === 0;

/**
 * Saves one staff note. Online it goes straight up; with no connection, or when the request did not
 * finish, it joins the device's note queue and says so. A turned-away note (cap, device, target)
 * shows the server's reason and stays on the form. The key is kept until the note is saved, so a
 * retry is the same note.
 */
export function useQuickNote(api: ScanApi, runtime: ScanRuntime, online: boolean) {
  const [local, setLocal] = useState<{ owner: string; notes: LocalNote[] }>({
    owner: '',
    notes: [],
  });
  const key = useRef<{ body: string; key: string } | null>(null);

  const save = useCallback(
    async (target: NoteTarget, owner: string, body: string): Promise<boolean> => {
      const keep = (offline: boolean) => {
        key.current = null;
        setLocal((was) => ({
          owner,
          notes: [{ id: scanId(), body, offline }, ...(was.owner === owner ? was.notes : [])],
        }));
        toast.success(
          offline ? SCAN_IDENTIFY_COPY.notes.savedOffline : SCAN_IDENTIFY_COPY.notes.saved,
        );
        return true;
      };
      const queue = async () => {
        await runtime.notes.add(target, body);
        return keep(true);
      };
      if (!online || !('passId' in target)) return queue();
      const sent = key.current?.body === body ? key.current : { body, key: scanId() };
      key.current = sent;
      try {
        await api.addNote(target.passId, { body, idempotencyKey: sent.key });
        return keep(false);
      } catch (error) {
        if (queued(error)) return queue();
        const code = error instanceof ApiError ? (error.code ?? '') : '';
        const known = SCAN_IDENTIFY_COPY.errors[code as keyof typeof SCAN_IDENTIFY_COPY.errors];
        toast.error(known ?? 'Try again.', 'Note not saved');
        return false;
      }
    },
    [api, runtime, online],
  );
  return { save, local };
}
