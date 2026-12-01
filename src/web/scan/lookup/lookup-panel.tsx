import { useEffect, useRef } from 'react';
import type { ScanCard } from '../../../shared/contracts/scan.ts';
import { Button } from '../../ui/button.tsx';
import { Callout } from '../../ui/callout.tsx';
import { FormField } from '../../ui/field.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { ScanTextField } from '../input/wedge-field.tsx';
import { LookupConfirm } from './lookup-confirm.tsx';
import { LookupResults } from './lookup-results.tsx';
import { useCodeField } from './use-code-field.ts';
import { useLookup } from './use-lookup.ts';
import './lookup.css';

export interface LookupPanelProps {
  open: boolean;
  api: ScanApi;
  onCheckIn: (card: ScanCard, actionId: string) => void;
  onCode: (code: string) => void;
  /** Door posture: check in a pass by id through the scan path, with no resolve. */
  onGo?: (passId: string) => void;
  /** Assign mode: a picked person goes to the tag card, and Check in is not offered. */
  onPass?: (passId: string) => void;
  allowPeople?: boolean;
  /** The event lets a guest who is in go out and back. */
  reentry?: boolean;
  orgId?: string;
  timeZone?: string;
  inline?: boolean;
  onEditing?: (editing: boolean) => void;
}
export function LookupPanel({
  open,
  api,
  onCheckIn,
  onCode,
  onGo,
  onPass,
  allowPeople = true,
  reentry = false,
  orgId,
  timeZone,
  inline = false,
  onEditing,
}: LookupPanelProps) {
  const lookup = useLookup(
    api,
    open,
    allowPeople,
    onCode,
    onPass,
    inline ? undefined : onCheckIn,
    inline ? undefined : onGo,
  );
  const { q, picked, busy, seconds, error, result } = lookup;
  const field = useRef<HTMLInputElement>(null);
  const onField = useCodeField(lookup, field);
  useEffect(() => {
    if (!picked && open && !inline) field.current?.focus();
  }, [picked, open, inline]);
  useEffect(() => {
    onEditing?.(Boolean(q || picked));
  }, [q, picked, onEditing]);
  return (
    <fieldset
      className="scan-lookup-content min-w-0 border-0"
      aria-label="Pass lookup"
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
          <FormField label={allowPeople ? 'Name, email or code' : 'Code'}>
            {(props) => (
              <ScanTextField
                {...props}
                ref={field}
                data-scan-code
                data-operator-search={inline || undefined}
                value={lookup.shown}
                onChange={onField}
                onValueRestore={lookup.change}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                maxLength={1024}
                disabled={seconds > 0}
              />
            )}
          </FormField>
          <Button
            type="submit"
            loading={lookup.selecting}
            disabled={!q.trim() || seconds > 0 || lookup.selecting}
          >
            Find pass
          </Button>
          {error ? (
            <Callout tone="danger">
              {error}
              <Button variant="link" onClick={lookup.retry}>
                Retry
              </Button>
            </Callout>
          ) : null}
          {seconds ? <p role="status">Too many lookups. Try again in {seconds} s.</p> : null}
          {allowPeople ? (
            <LookupResults
              result={result}
              busy={busy}
              query={q}
              onPick={lookup.pick}
              onCheckIn={inline || onPass ? undefined : lookup.checkIn}
              pending={lookup.selecting ? (lookup.target ?? '') : null}
              reentry={reentry}
            />
          ) : (
            <p className="text-sm text-fg-muted">Enter the full code and press Enter.</p>
          )}
        </form>
      )}
    </fieldset>
  );
}
