import { useEffect, useRef } from 'react';
import type { ScanCard } from '../../../shared/contracts/scan.ts';
import { SCAN_COPY, scanLine } from '../../../shared/copy/scan.ts';
import { Button } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { ScanTextField } from '../input/wedge-field.tsx';
import { LookupConfirm } from './lookup-confirm.tsx';
import { LookupResults } from './lookup-results.tsx';
import { useLookup } from './use-lookup.ts';
import './lookup.css';

export interface LookupBodyProps {
  open: boolean;
  api: ScanApi;
  onCheckIn: (card: ScanCard, actionId: string) => void;
  onCode: (code: string) => void;
  /** Assign mode: a picked person goes to the tag card, and Check in is not offered. */
  onPass?: (passId: string) => void;
  allowPeople?: boolean;
  orgId?: string;
  timeZone?: string;
  inline?: boolean;
  onEditing?: (editing: boolean) => void;
}
export function LookupBody({
  open,
  api,
  onCheckIn,
  onCode,
  onPass,
  allowPeople = true,
  orgId,
  timeZone,
  inline = false,
  onEditing,
}: LookupBodyProps) {
  const lookup = useLookup(api, open, allowPeople, onCode, onPass);
  const { q, picked, busy, seconds, error, result } = lookup;
  const L = SCAN_COPY.lookup;
  const LABEL = allowPeople ? L.placeholder : L.codeOnly;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!picked && open && !inline) field.current?.focus();
  }, [picked, open, inline]);
  useEffect(() => {
    onEditing?.(Boolean(q || picked));
  }, [q, picked, onEditing]);
  return (
    <fieldset
      className="scan-lookup-content min-w-0 border-0"
      aria-label={L.region}
      data-lookup-editing={Boolean(q || picked)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          if (picked) lookup.back();
          else lookup.change('');
        }
        if (e.key === 'ArrowDown' && e.target === field.current) {
          e.preventDefault();
          e.currentTarget.querySelector<HTMLElement>('[data-lookup-result]')?.focus();
        }
      }}
    >
      {picked ? (
        <LookupConfirm
          picked={picked}
          busy={busy}
          onBack={lookup.back}
          {...(onPass ? {} : { onCheckIn })}
          orgId={orgId}
          timeZone={timeZone}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            lookup.submit();
          }}
          className="flex flex-col gap-4"
        >
          <ScanTextField
            ref={field}
            data-scan-code
            data-operator-search={inline || undefined}
            aria-label={LABEL}
            placeholder={LABEL}
            value={q}
            onChange={(e) => lookup.change(e.target.value)}
            onValueRestore={lookup.change}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={1024}
            disabled={seconds > 0}
          />
          <Button
            type="submit"
            loading={lookup.selecting}
            disabled={!q.trim() || seconds > 0 || lookup.selecting}
          >
            {L.submit}
          </Button>
          {error ? (
            <Callout tone="danger">
              {error}
              <Button variant="link" onClick={lookup.retry}>
                {L.retry}
              </Button>
            </Callout>
          ) : null}
          {seconds ? <p role="status">{scanLine(L.rateLimited, { seconds })}</p> : null}
          {allowPeople ? (
            <LookupResults
              result={result}
              busy={busy}
              query={q}
              onPick={lookup.pick}
              onClear={() => lookup.change('')}
            />
          ) : null}
        </form>
      )}
    </fieldset>
  );
}
