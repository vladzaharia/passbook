import { Search, UserRound } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { FormField } from '../../../ui/field.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import { HOST_MIN, HOST_SEARCHES } from '../reduce-walkin.ts';
import type { WalkInPicker } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';
import { applyKey, KioskKeyboard } from './kiosk-keyboard.tsx';
import { PanelNote, PRIVATE_INPUT } from './panel-shell.tsx';

/**
 * Who the guest is visiting. Nobody is listed until a search of three letters or more runs, and only
 * when the guest asks: each search counts against the device's lookup budget.
 */
export function WalkinHost({
  picker,
  searches,
  hostId,
  dispatch,
}: {
  picker: WalkInPicker;
  searches: number;
  hostId: string | undefined;
  dispatch: Dispatch;
}) {
  const { query, results, busy, failed } = picker;
  const ready = query.trim().length >= HOST_MIN && !busy && searches < HOST_SEARCHES;
  const set = (value: string) => dispatch({ type: 'walkInHost', op: { is: 'query', value } });
  const search = () => {
    if (ready) dispatch({ type: 'walkInHost', op: { is: 'search' } });
  };
  return (
    <>
      <form
        className="kwalk-search"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <FormField label={KIOSK_COPY.walkIn.visiting}>
          {(c) => (
            <ScanTextField
              {...c}
              {...PRIVATE_INPUT}
              className="kpanel-input"
              inputMode="none"
              type="text"
              maxLength={40}
              autoFocus
              value={query}
              disabled={busy}
              onChange={(e) => set(e.target.value)}
              onValueRestore={set}
            />
          )}
        </FormField>
        <KioskButton
          testId="kiosk-walkin-search"
          icon={<Search aria-hidden />}
          disabled={!ready}
          onClick={search}
        >
          {KIOSK_COPY.walkIn.search}
        </KioskButton>
      </form>
      {failed ? <PanelNote>{KIOSK_COPY.walkIn.searchFailed}</PanelNote> : null}
      {results && results.length === 0 && !failed ? (
        <PanelNote>{KIOSK_COPY.walkIn.noOne}</PanelNote>
      ) : null}
      {results && results.length > 0 ? (
        <ul className="kwalk-hosts" data-testid="kiosk-walkin-hosts">
          {results.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                className="kpanel-row"
                aria-pressed={h.id === hostId}
                onClick={() => dispatch({ type: 'walkInHost', op: { is: 'pick', host: h } })}
              >
                <UserRound aria-hidden />
                {h.displayName}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {hostId ? (
        <KioskButton
          tone="quiet"
          full
          testId="kiosk-walkin-nohost"
          onClick={() => dispatch({ type: 'walkInHost', op: { is: 'clear' } })}
        >
          {KIOSK_COPY.walkIn.noHost}
        </KioskButton>
      ) : null}
      <KioskKeyboard
        layout="letters"
        action={KIOSK_COPY.walkIn.search}
        actionLabel={KIOSK_COPY.walkIn.search}
        onAction={search}
        onKey={(k) => set(applyKey(query, k, 'letters', 40))}
        onBack={() => set(applyKey(query, 'back', 'letters'))}
      />
    </>
  );
}
