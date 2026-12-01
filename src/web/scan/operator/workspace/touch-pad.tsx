import { flushSync } from 'react-dom';
import { SCAN_TRAY_COPY as COPY } from '../../../../shared/copy/scan-tray.ts';
import { Keypad } from '../../ui/keypad.tsx';
import type { useOperator } from '../use-operator.ts';
import { searchField } from './focus.ts';

/** The digits keypad under the field: ABC in its corner, and a filled Look up. */
export function TouchPad({ op }: { op: ReturnType<typeof useOperator> }) {
  const q = op.ui.query;
  const paused = !op.state.focused || op.state.loop.s === 'paused';
  const offline = !op.state.online;
  const letters = () => {
    // Focus only inside the tap, so the soft keyboard opens.
    flushSync(() => op.setPad(false));
    searchField()?.focus();
  };
  return (
    <div className="op-pad">
      <Keypad
        corner={
          <button
            type="button"
            className="scan-key"
            data-kind="mode"
            aria-label={COPY.lettersLabel}
            aria-disabled={offline || paused || undefined}
            onClick={() => !offline && !paused && letters()}
          >
            {COPY.letters}
          </button>
        }
        disabled={paused}
        onDigit={(digit) => op.setQuery(q + digit)}
        onDelete={() => op.setQuery(q.slice(0, -1))}
      />
      <button
        type="button"
        className="scan-tray-btn"
        data-variant="filled"
        disabled={paused || !q.trim()}
        onClick={() => {
          op.lookup.submit();
          if (op.allowPeople && op.state.online) op.setPad(false);
        }}
      >
        {COPY.lookUp}
      </button>
    </div>
  );
}
