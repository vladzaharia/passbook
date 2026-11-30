import { useCallback, useEffect, useRef, useState } from 'react';
import { SCAN_HELP_COPY as HELP } from '../../../shared/copy/scan-help.ts';
import { ApiError, errorMessage } from '../../lib/errors.ts';
import { Button } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { toFail } from '../api/to-fail.ts';
import type { PinNote } from '../machine/fail.ts';
import { PinSheet } from '../ui/pin-sheet.tsx';

const HOLD_MS = 2000;

/**
 * Back to scanning, on the customer face. Hold to ask; the server answers with a PIN request when
 * the org has staff. Nothing here decides: the role changes only when the server says so.
 */
export function RoleUnlock({ api, refetch }: { api: ScanApi; refetch: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = useCallback(() => clearTimeout(timer.current), []);
  useEffect(() => stop, [stop]);
  async function back() {
    setError('');
    try {
      await api.setRole({ role: 'scan' });
      await refetch();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'UNLOCK_REQUIRED') setAsking(true);
      else setError(errorMessage(cause));
    }
  }
  const start = () => {
    stop();
    timer.current = setTimeout(() => void back(), HOLD_MS);
  };
  return (
    <>
      <div className="fixed left-3 bottom-3 z-10 flex flex-col items-start gap-2">
        {error ? <Callout tone="danger">{error}</Callout> : null}
        <Button
          variant="ghost"
          size="sm"
          className="scan-hold-switch"
          onPointerDown={start}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          onKeyDown={(e) => e.key === 'Enter' && !e.repeat && start()}
          onKeyUp={stop}
        >
          Hold to switch back
        </Button>
      </div>
      <UnlockSheet
        open={asking}
        api={api}
        refetch={refetch}
        onClose={() => setAsking(false)}
        onError={setError}
      />
    </>
  );
}

function UnlockSheet({
  open,
  api,
  refetch,
  onClose,
  onError,
}: {
  open: boolean;
  api: ScanApi;
  refetch: () => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<PinNote>();
  async function submit(pin: string) {
    setBusy(true);
    setNote(undefined);
    try {
      await api.setRole({ role: 'scan', unlock: { pin } });
      await refetch();
    } catch (cause) {
      const fail = toFail(cause);
      if (fail.error === 'pin_locked')
        setNote({
          locked: true,
          ...(fail.retryAfterMs ? { retryAfterMs: fail.retryAfterMs } : {}),
        });
      else if (fail.error === 'pin_invalid') setNote({ triesLeft: fail.triesLeft ?? 0 });
      else if (fail.error === 'forbidden') {
        onClose();
        onError(errorMessage(cause));
      } else setNote({ unreachable: true });
      setBusy(false);
    }
  }
  if (!open) return null;
  return (
    <PinSheet
      mode="your-pin"
      title={HELP.pin.yourPin}
      line="Back to scanning?"
      note={note}
      busy={busy}
      testId="scan-unlock"
      onApprove={(_id, pin) => void submit(pin)}
      onCancel={() => !busy && onClose()}
    />
  );
}
