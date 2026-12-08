import { Camera, Search, X } from 'lucide-react';
import {
  type ChangeEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { SCAN_TRAY_COPY as TRAY } from '../../../../shared/copy/scan-tray.ts';
import { Kbd as KitKbd } from '../../../ui/kbd.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import { useCodeField } from '../../lookup/use-code-field.ts';
import { ariaKeys, detectPlatform } from '../keys.ts';
import { RESULT_LIST_ID, resultId } from '../lists/search-results.tsx';
import { searching } from '../operator-model.ts';
import type { useOperator } from '../use-operator.ts';
import type { CameraControl } from './camera-dock.tsx';
import { searchField } from './focus.ts';
import { InputCards } from './input-cards.tsx';
import { useCurrentInputMode } from './input-mode.ts';

const C = OPERATOR_COPY;

export type Readiness = 'ready' | 'blurred' | 'offline';

/** The kit cap, sized for the console. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <KitKbd className="op-kbd rounded-[5px] border-(--op-line) px-[5px] font-[inherit]">
      {children}
    </KitKbd>
  );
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
  camera = null,
  above = null,
  onEdit,
  fieldRef,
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
  /** Compact tier: the camera opens from the field, not from a dock. */
  camera?: CameraControl | null;
  /** An edit made in the grouped display (a QuadCode in progress): the caret stays on its character. */
  onEdit?: (e: ChangeEvent<HTMLInputElement>) => void;
  fieldRef?: RefObject<HTMLInputElement | null>;
  /** The inputs that are present, as cards over the Search card. */
  above?: ReactNode;
}) {
  const touch = useCurrentInputMode() === 'touch';
  useDismissOutside(touch);
  const offline = readiness === 'offline';
  const platform = detectPlatform();
  const [focused, setFocused] = useState(false);
  const togglePad = () => {
    // Focus only inside the tap, so the soft keyboard opens.
    flushSync(() => onPad?.(!pad));
    if (pad) searchField()?.focus();
    else searchField()?.blur();
  };
  return (
    <search className="op-command" aria-label={C.landmark.search} data-touch={touch || undefined}>
      {above}
      <div className="op-card op-search-card">
        <h2 className="op-cap">{C.hints.search}</h2>
        <div className="op-field" data-filled={value ? '' : undefined}>
          <Search aria-hidden />
          <ScanTextField
            ref={fieldRef}
            data-scan-code
            data-operator-search
            {...(touch
              ? {
                  role: 'searchbox',
                  readOnly: readiness === 'blurred',
                  'aria-disabled': readiness === 'blurred' || undefined,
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
                  'aria-keyshortcuts': ['/', '⌘K', '⌘↵']
                    .map((k) => ariaKeys(k, platform))
                    .join(' '),
                })}
            aria-label={C.field.label}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={1024}
            placeholder={
              offline ? C.field.offline : allowPeople ? C.field.placeholder : C.field.code
            }
            value={value}
            onChange={(e) => (onEdit ? onEdit(e) : onChange(e.target.value))}
            onValueRestore={onChange}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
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
              {camera?.available ? (
                <button
                  type="button"
                  className="op-field-btn"
                  aria-label={C.input.camera}
                  aria-pressed={camera.open}
                  aria-disabled={camera.paused || undefined}
                  onClick={camera.open ? camera.close : camera.start}
                >
                  <Camera aria-hidden />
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
              {value ? <Kbd>Esc</Kbd> : focused ? null : <Kbd>/</Kbd>}
            </span>
          )}
        </div>
        {offline ? (
          <p className="op-ready" data-state={readiness}>
            <span className="op-ready-live">
              <span className="op-pulse" aria-hidden />
              {offline
                ? C.status.offline
                : readiness === 'blurred'
                  ? C.ready.blurred
                  : C.ready.line}
            </span>
            {offline ? <span>{C.ready.offline}</span> : null}
          </p>
        ) : null}
      </div>
    </search>
  );
}

/** The field wired to the operator: its text, the highlighted result and the keypad choice. */
export function OperatorField({
  op,
  readiness,
  camera = null,
  reader = true,
  wide = null,
}: {
  op: ReturnType<typeof useOperator>;
  readiness: Readiness;
  camera?: CameraControl | null;
  reader?: boolean;
  wide?: CameraControl | null;
}) {
  const { ui, results } = op;
  const open = searching(ui);
  const fieldRef = useRef<HTMLInputElement>(null);
  const onEdit = useCodeField(
    { q: op.lookup.q, shown: op.lookup.shown, change: op.setQuery },
    fieldRef,
  );
  return (
    <CommandField
      value={op.lookup.shown}
      onEdit={onEdit}
      fieldRef={fieldRef}
      onChange={op.setQuery}
      readiness={readiness}
      allowPeople={op.allowPeople}
      searching={open}
      activeId={
        open && ui.highlight >= 0 && results[ui.highlight] ? resultId(ui.highlight) : undefined
      }
      pad={op.pad}
      onPad={op.setPad}
      camera={camera}
      above={<InputCards op={op} camera={wide} reader={reader} readiness={readiness} />}
    />
  );
}
