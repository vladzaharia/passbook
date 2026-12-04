import { useCallback, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import type { ScanCard, ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { ScanLookupResultSchema } from '../../../shared/contracts/scan-session.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import { strictEmail } from '../../../shared/email.ts';
import { errorMessage } from '../../lib/errors.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { isSetupUrl } from '../input/setup-url.ts';
import { typedCode } from '../input/typed-print-code.ts';
import { scanId } from '../platform/id.ts';
import { shownCode } from './typed-code.ts';

type Results = z.infer<typeof ScanLookupResultSchema>;
const searchable = (q: string) =>
  q.length >= 3 && q.length <= 120 && (!q.includes('@') || strictEmail(q) !== null);

export function useLookup(
  api: ScanApi,
  open: boolean,
  allowPeople: boolean,
  onCode: (code: string) => void,
  /** Assign mode: a picked person is the pass for the tag; nothing is checked in. */
  onPass?: (passId: string) => void,
  /** Handheld: a result checks in on one tap, with no confirm view. */
  onCheckIn?: (card: ScanCard, actionId: string) => void,
  /** At the door: a result goes to the scan path by pass id, one request, no resolve. */
  onGo?: (passId: string) => void,
) {
  const [q, setQ] = useState('');
  const [result, setResult] = useState<Results | null>(null);
  const [picked, setPicked] = useState<ScanOutcome | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    request.current?.abort();
  }, []);
  const run = useCallback(
    async (work: (signal: AbortSignal) => Promise<void>, selection = false) => {
      cancel();
      const ac = new AbortController();
      request.current = ac;
      setBusy(true);
      setSelecting(selection);
      setError('');
      try {
        await work(ac.signal);
      } catch (cause) {
        if (!ac.signal.aborted) {
          if (cause instanceof ScanApiError && cause.status === 429)
            setRetryAt(Date.now() + (cause.retryAfterMs ?? 40_000));
          else
            setError(
              cause instanceof ScanApiError
                ? errorMessage(cause)
                : 'Could not look up this pass. Check your connection.',
            );
        }
      } finally {
        if (request.current === ac) {
          setBusy(false);
          setSelecting(false);
          setTarget(null);
        }
      }
    },
    [cancel],
  );
  useEffect(() => {
    if (!retryAt) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(left);
      if (!left) setRetryAt(0);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [retryAt]);
  useEffect(() => {
    if (!open) {
      setQ('');
      setPicked(null);
      setResult(null);
      setError('');
      setBusy(false);
      setSelecting(false);
    }
  }, [open]);
  useEffect(() => {
    if (
      open &&
      !picked &&
      allowPeople &&
      searchable(q.trim()) &&
      !isSetupUrl(q) &&
      !typedCode(q) &&
      !retryAt
    )
      timer.current = setTimeout(() => {
        void run(async (signal) => {
          const rows = await api.lookup({ q: q.trim() }, { signal });
          if (!signal.aborted) setResult(rows);
        });
      }, 250);
    return cancel;
  }, [api, q, open, picked, allowPeople, retryAt, run, cancel]);

  const resolve = (input: { code: string } | { passId: string }, signal: AbortSignal) =>
    api.resolve(
      { idempotencyKey: scanId(), input: { ...input, method: 'manual' }, clientTs: Date.now() },
      { signal },
    );
  /** Resolve a pass and check it in at once; anything that cannot be checked in opens the confirm view. */
  const resolveAndGo = async (passId: string, signal: AbortSignal) => {
    if (onGo && !onPass) {
      onGo(passId);
      return;
    }
    const selected = await resolve({ passId }, signal);
    if (signal.aborted) return;
    const action =
      selected.kind === 'ready'
        ? selected.card?.actions.find((a) => a.kind === 'check_in' && a.available && !a.lock)
        : undefined;
    if (onCheckIn && !onPass && selected.card && action) onCheckIn(selected.card, action.id);
    else setPicked(selected);
  };
  function submit() {
    const typed = typedCode(q);
    const query = typed && typed !== 'bad' ? typed.code : q.trim();
    if (!query || retryAt || selecting) return;
    if (typed === 'bad') {
      cancel();
      setError(SCAN_TRAY_COPY.notRecognised);
      return;
    }
    if (!allowPeople) {
      cancel();
      onCode(query);
      return;
    }
    void run(async (signal) => {
      const found = await resolve({ code: query }, signal);
      if (signal.aborted) return;
      // A code that names several passes must not go round again as a code: search by name instead.
      const several = onPass !== undefined && found.reason === 'ambiguous';
      if (found.reason !== 'not_found' && !several) {
        onCode(query);
        return;
      }
      if (!searchable(query)) {
        if (several) setError(SCAN_TRAY_COPY.several);
        else setPicked(found);
        return;
      }
      const rows = await api.lookup({ q: query }, { signal });
      if (signal.aborted) return;
      setResult(rows);
      if (rows.items.length === 1 && !rows.more) {
        const row = rows.items[0];
        if (row && onPass) {
          onPass(row.passId);
        } else if (row) {
          await resolveAndGo(row.passId, signal);
        }
      }
    }, true);
  }
  return {
    q,
    shown: shownCode(q),
    result,
    picked,
    error,
    busy,
    selecting,
    seconds,
    submit,
    change(value: string) {
      cancel();
      setQ(value);
      setResult(null);
      setError('');
      setBusy(false);
      setSelecting(false);
    },
    checkIn(passId: string) {
      if (retryAt || selecting || !(onCheckIn || onGo) || onPass) return;
      setTarget(passId);
      void run((signal) => resolveAndGo(passId, signal), true);
    },
    target,
    pick(passId: string) {
      if (retryAt || selecting) return;
      if (onPass) {
        onPass(passId);
        return;
      }
      void run(async (signal) => {
        const selected = await resolve({ passId }, signal);
        if (!signal.aborted) setPicked(selected);
      }, true);
    },
    back: () => setPicked(null),
    retry: submit,
  };
}
