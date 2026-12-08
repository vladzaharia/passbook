import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { ActionButton } from '../ui/action-button.tsx';
import { LOOK_COPY } from './look-copy.ts';

const C = SCAN_IDENTIFY_COPY.result;

/**
 * The action row under a Look up card: Check in now (one pass; several have their own buttons),
 * Add note and Done. Hide, don't disable: a pass that cannot check in has no button.
 */
export function LookActions({
  checkIn,
  again,
  rowCheckIn,
  onNote,
  onSearch,
  onRetry,
  onDone,
}: {
  /** The one pass's Check in now; absent when it cannot, or when several rows carry their own. */
  checkIn?: (() => void) | undefined;
  again?: boolean;
  /** Several passes: their own Check in buttons are on screen, so Done stays neutral. */
  rowCheckIn?: boolean;
  onNote?: (() => void) | undefined;
  /** No match: back to the roster search. */
  onSearch?: (() => void) | undefined;
  /** The request did not finish. */
  onRetry?: (() => void) | undefined;
  onDone: () => void;
}) {
  return (
    <>
      {checkIn ? (
        <ActionButton primary variant="filled" data-testid="scan-look-checkin" onClick={checkIn}>
          {again ? C.checkInAgain : C.checkInNow}
        </ActionButton>
      ) : null}
      {onRetry ? (
        <ActionButton primary variant="filled" data-testid="scan-look-retry" onClick={onRetry}>
          {LOOK_COPY.failed.retry}
        </ActionButton>
      ) : null}
      {onSearch ? (
        <ActionButton primary variant="filled" data-testid="scan-look-search" onClick={onSearch}>
          {SCAN_IDENTIFY_COPY.notFound.search}
        </ActionButton>
      ) : null}
      {onNote ? (
        <ActionButton data-testid="scan-note-open" onClick={onNote}>
          {C.addNote}
        </ActionButton>
      ) : null}
      <ActionButton
        shape="fixed"
        data-testid="scan-look-done"
        {...(checkIn || onSearch || onRetry || rowCheckIn
          ? {}
          : { primary: true, variant: 'filled' as const })}
        onClick={onDone}
      >
        {C.done}
      </ActionButton>
    </>
  );
}
