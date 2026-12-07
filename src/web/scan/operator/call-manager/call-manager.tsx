import { useEffect, useState } from 'react';
import { BRAND } from '../../../../generated/brand-marks/greenlight.ts';
import { SCAN_HELP_COPY } from '../../../../shared/copy/scan-help.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { BrandMark } from '../../../ui/brand-mark.tsx';
import { Button } from '../../../ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/popover.tsx';
import { toast } from '../../../ui/toaster.tsx';
import { serverNow } from '../../api/server-clock.ts';
import { ScanTextField } from '../../input/wedge-field.tsx';
import type { CallManager } from './use-call-manager.ts';
import './call-manager.css';

const C = OPERATOR_COPY.callManager;

/** m:ss from a start, ticking once a second while shown. */
function useElapsed(since: number | null): string {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const lineOf = (m: CallManager): string =>
  m.state === 'claimed'
    ? m.name
      ? C.coming.replace('{name}', m.name)
      : C.comingNoName
    : m.state === 'none'
      ? C.none
      : C.waiting;

function Details({ m, close }: { m: CallManager; close: () => void }) {
  const elapsed = useElapsed(m.raisedAt);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const submit = () => {
    const body = text.trim();
    if (!body) return;
    void m.note(body).then((ok) => {
      if (!ok) {
        toast.error(C.noteFailed[1], C.noteFailed[0]);
        return;
      }
      setText('');
      setAdding(false);
      setSent(true);
    });
  };
  return (
    <div className="op-call-pop">
      <p className="op-call-elapsed">
        {m.state === 'none'
          ? C.none
          : (m.state === 'claimed' ? C.elapsedComing : C.elapsedWaiting).replace('{time}', elapsed)}
      </p>
      {adding ? (
        <form
          className="op-call-note"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <ScanTextField
            autoFocus
            value={text}
            maxLength={280}
            aria-label={C.noteLabel}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={!text.trim()}>
            {C.send}
          </Button>
        </form>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
          {C.addNote}
        </Button>
      )}
      {sent ? (
        <p className="op-call-sent" role="status">
          {C.sent}
        </p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          m.cancel();
          close();
        }}
      >
        {C.cancelRequest}
      </Button>
    </div>
  );
}

/**
 * Call manager in the status bar: the Greenlight mark fills with its colour on the tap, the button
 * takes a dashed amber border while it waits and a solid green one once someone is coming, and a
 * pill carries the words, Cancel and a popover. No motion chunk: the fill is CSS.
 */
export function CallManagerControl({ m }: { m: CallManager }) {
  const [open, setOpen] = useState(false);
  if (!m.visible) return null;
  const active = m.state !== 'idle';
  const label = SCAN_HELP_COPY.requester.callManager;
  return (
    <span className="op-status-call" data-state={m.state}>
      <span className="op-call-live" role="status" aria-label={C.status}>
        {active ? lineOf(m) : ''}
      </span>
      <button
        type="button"
        className="op-call-btn"
        data-state={m.state}
        aria-busy={m.busy || undefined}
        onClick={() => {
          if (!active && !m.busy) m.send();
        }}
      >
        <span className="op-call-mark" aria-hidden>
          <BrandMark brand={BRAND} mono size={16} />
          <span className="op-call-fill">
            <BrandMark brand={BRAND} size={16} />
          </span>
        </span>
        {label}
      </button>
      {active ? (
        <span className="op-call-pill" data-state={m.state}>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="op-call-line">
                {lineOf(m)}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              side="top"
              collisionPadding={8}
              className="op-call-popover"
            >
              <Details m={m} close={() => setOpen(false)} />
            </PopoverContent>
          </Popover>
          <button type="button" className="op-call-cancel" onClick={m.cancel}>
            {C.cancel}
          </button>
        </span>
      ) : null}
    </span>
  );
}
