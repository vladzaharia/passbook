import { useEffect, useState } from 'react';
import { BRAND } from '@/generated/brand-marks/greenlight.ts';
import { NOTE_MAX } from '../../../shared/contracts/scan-history.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { BrandMark } from '../../ui/brand-mark.tsx';
import { serverNow } from '../api/server-clock.ts';
import { type CallManagerHandle, callLine } from '../help/use-call-manager.ts';
import { ScanTextField } from '../input/wedge-field.tsx';
import { Tray } from './tray.tsx';
import './call-manager.css';

const C = SCAN_HELP_COPY.requester;

/** m:ss since the call was raised, ticking each second. */
function useElapsed(since: number | null): string {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (since === null) return;
    setNow(serverNow());
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, [since]);
  const s = since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Call manager in the input bar (BL17-P6a): a round button left of the mode toggle, and while a
 * call is live a tab on the bar's top edge that says where it stands. The ring on the button says
 * it too, by shape: dashed waiting, solid claimed, dotted when nobody is online.
 */
export function CallManager({
  status,
  name,
  raisedAt,
  busy,
  call,
  cancel,
  note,
  defaultSheet = false,
}: CallManagerHandle & { defaultSheet?: boolean }) {
  const [sheet, setSheet] = useState(defaultSheet);
  const [fillOn, setFillOn] = useState(false);
  const [text, setText] = useState('');
  const live = status !== 'idle';
  useEffect(() => {
    if (!live) setSheet(false);
  }, [live]);
  useEffect(() => {
    if (!fillOn) return;
    const t = setTimeout(() => setFillOn(false), 900);
    return () => clearTimeout(t);
  }, [fillOn]);
  const elapsed = useElapsed(raisedAt);
  const onButton = () => {
    if (live) return setSheet(true);
    setFillOn(true);
    call();
  };
  const line = callLine(status, name);
  const sheetLine = callLine(status, name, status === 'none' ? undefined : elapsed);
  return (
    <>
      <button
        type="button"
        className="scan-bar-btn scan-cm"
        data-testid="scan-call-manager"
        data-status={status}
        data-fill={fillOn ? '' : undefined}
        aria-label={C.callManager}
        title={C.callManager}
        disabled={busy && !live}
        onClick={onButton}
      >
        <span className="scan-cm-mark" aria-hidden>
          <BrandMark brand={BRAND} size={24} mono />
          <BrandMark brand={BRAND} size={24} className="scan-cm-fill" />
        </span>
      </button>
      {live ? (
        <div className="scan-cm-tab" data-status={status} data-testid="scan-call-tab">
          <span className="scan-sr" role="status" aria-live="polite">
            {line}
          </span>
          <button
            type="button"
            className="scan-cm-line"
            aria-label={C.callStatusOpen}
            onClick={() => setSheet(true)}
          >
            <span aria-hidden>{line}</span>
          </button>
          <button
            type="button"
            className="scan-cm-cancel"
            disabled={busy}
            onClick={() => void cancel()}
          >
            {C.cancelShort}
          </button>
        </div>
      ) : null}
      {sheet && live ? (
        <Tray
          label={C.callManager}
          onClose={() => setSheet(false)}
          testId="scan-call-sheet"
          className="scan-cm-tray"
        >
          <div className="scan-tray-body">
            <p className="scan-cm-sheet-line">
              <span>{sheetLine}</span>
            </p>
            <ScanTextField
              aria-label={C.addNote}
              placeholder={C.addNote}
              maxLength={NOTE_MAX}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onValueRestore={setText}
            />
            <button
              type="button"
              className="scan-tray-btn"
              data-variant="filled"
              disabled={busy || text.trim() === ''}
              onClick={async () => {
                if (await note(text.trim())) {
                  setText('');
                  setSheet(false);
                }
              }}
            >
              {C.addNote}
            </button>
            <button
              type="button"
              className="scan-tray-btn"
              disabled={busy}
              onClick={async () => {
                if (await cancel()) setSheet(false);
              }}
            >
              {C.cancel}
            </button>
          </div>
        </Tray>
      ) : null}
    </>
  );
}
