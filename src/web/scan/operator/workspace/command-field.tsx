import { Search, X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { flushSync } from 'react-dom';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { SCAN_TRAY_COPY as TRAY } from '../../../../shared/copy/scan-tray.ts';
import { ScanTextField } from '../../input/wedge-field.tsx';
import { RESULT_LIST_ID, resultId } from '../lists/search-results.tsx';
import { searching } from '../operator-model.ts';
import type { useOperator } from '../use-operator.ts';
import { searchField } from './focus.ts';
import { useCurrentInputMode } from './input-mode.ts';

const C = OPERATOR_COPY;

export type Readiness = 'ready' | 'paused' | 'offline';

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="op-kbd">{children}</kbd>;
}

/** The soft keyboard goes away on a pointerdown outside the field and its results, never on a scroll. */
function useDismissOutside(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const onDown = (e: PointerEvent) => {
      const field = searchField();
      if (field && document.activeElement === field && e.target instanceof Element)
        if (!e.target.closest('.op-command, .op-panel[data-results]')) field.blur();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [on]);
}

/** The one input: names, emails and codes. A scan lands here from anywhere; it never types in. */
export function CommandField({
  value,
  onChange,
  readiness,
  allowPeople,
  searching,
  activeId,
  pad = false,
  onPad,
}: {
  value: string;
  onChange: (value: string) => void;
  readiness: Readiness;
  allowPeople: boolean;
  searching: boolean;
  activeId: string | undefined;
  /** Touch: the keypad is showing instead of the soft keyboard. */
  pad?: boolean;
  onPad?: (next: boolean) => void;
}) {
  const touch = useCurrentInputMode() === 'touch';
  useDismissOutside(touch);
  const offline = readiness === 'offline';
  const line = offline ? C.ready.offline : readiness === 'paused' ? C.ready.paused : null;
  const togglePad = () => {
    // Focus only inside the tap, so the soft keyboard opens.
    flushSync(() => onPad?.(!pad));
    if (pad) searchField()?.focus();
    else searchField()?.blur();
  };
  return (
    <search className="op-command" aria-label={C.landmark.search} data-touch={touch || undefined}>
      <div className="op-field" data-filled={value ? '' : undefined}>
        <Search aria-hidden />
        <ScanTextField
          data-scan-code
          data-operator-search
          {...(touch
            ? {
                role: 'searchbox',
                readOnly: readiness === 'paused',
                'aria-disabled': readiness === 'paused' || undefined,
                inputMode: pad ? ('none' as const) : ('search' as const),
                enterKeyHint: 'search' as const,
                autoCorrect: 'off',
                onKeyDown: (e: React.KeyboardEvent) => {
                  // A key that ends a composition is not Search.
                  if (e.nativeEvent.isComposing || e.keyCode === 229)
                    e.nativeEvent.stopPropagation();
                },
              }
            : {
                role: 'combobox',
                'aria-expanded': searching,
                'aria-controls': searching ? RESULT_LIST_ID : undefined,
                'aria-autocomplete': 'list' as const,
                'aria-activedescendant': activeId,
                'aria-keyshortcuts': '/ Meta+K Control+K',
              })}
          aria-label={C.field.label}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={1024}
          placeholder={offline ? C.field.offline : allowPeople ? C.field.placeholder : 'Code'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onValueRestore={onChange}
        />
        {touch ? (
          <>
            {value ? (
              <button
                type="button"
                className="op-field-btn"
                aria-label={C.field.clear}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange('');
                  searchField()?.focus();
                }}
              >
                <X aria-hidden />
              </button>
            ) : null}
            <button
              type="button"
              className="op-field-btn"
              data-kind="mode"
              aria-label={pad ? TRAY.lettersLabel : TRAY.digitsLabel}
              onClick={togglePad}
            >
              {pad ? TRAY.letters : TRAY.digits}
            </button>
          </>
        ) : (
          <span className="op-field-key" aria-hidden>
            <Kbd>{value ? 'Esc' : '/'}</Kbd>
          </span>
        )}
      </div>
      <p className="op-ready" data-state={readiness}>
        <span className="op-ready-live">
          <span className="op-pulse" aria-hidden />
          {offline ? C.status.offline : C.ready.line}
        </span>
        <span>{line}</span>
      </p>
    </search>
  );
}

/** The field wired to the operator: its text, the highlighted result and the keypad choice. */
export function OperatorField({
  op,
  readiness,
}: {
  op: ReturnType<typeof useOperator>;
  readiness: Readiness;
}) {
  const { ui, results } = op;
  const open = searching(ui);
  return (
    <CommandField
      value={op.lookup.q}
      onChange={op.setQuery}
      readiness={readiness}
      allowPeople={op.allowPeople}
      searching={open}
      activeId={
        open && ui.highlight >= 0 && results[ui.highlight] ? resultId(ui.highlight) : undefined
      }
      pad={op.pad}
      onPad={op.setPad}
    />
  );
}
