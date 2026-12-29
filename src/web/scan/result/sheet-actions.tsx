import { Nfc, Undo2 } from 'lucide-react';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { SCAN_TAG_COPY } from '../../../shared/copy/scan-tags.ts';
import { TAG_EXTRA_COPY } from '../assign/copy.ts';
import { holdVerbs } from '../machine/access-view.ts';
import type { ShownDirection } from '../machine/direction-view.ts';
import { groupAction } from '../machine/group-view.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import { ActionButton } from '../ui/action-button.tsx';
import { ApprovalDock, type DockApproval } from '../ui/approval-dock.tsx';
import { GroupDock } from '../ui/group-dock.tsx';
import { verbIcon } from '../ui/verb-icon.tsx';

/** Undo (while the last scan can still be undone) and the way into Recent scans. */
export function SheetRecent({
  onUndo,
  onRecent,
  onNote,
}: {
  onUndo?: (() => void) | undefined;
  onRecent?: (() => void) | undefined;
  onNote?: (() => void) | undefined;
}) {
  return (
    <>
      {onUndo ? (
        <ActionButton data-testid="scan-strip-undo" onClick={onUndo}>
          <Undo2 aria-hidden size={20} />
          Undo
        </ActionButton>
      ) : null}
      {onNote ? (
        <ActionButton data-testid="scan-note-open" onClick={onNote}>
          {SCAN_IDENTIFY_COPY.result.addNote}
        </ActionButton>
      ) : null}
      {onRecent ? (
        <ActionButton data-testid="scan-recent-open" onClick={onRecent}>
          Recent
        </ActionButton>
      ) : null}
    </>
  );
}

/**
 * The result sheet's action row, under the verdict: what the door's dock held. Let in, Done, the
 * group's Check in more, a manager's approval, Assign tag, and Undo with Recent. Nothing the
 * scanner cannot do is drawn; with no result (or an ok one) only Undo and Recent show.
 */
export function SheetActions({
  outcome,
  handheld = false,
  direction,
  approval,
  approving = false,
  tags,
  onUndo,
  onRecent,
  onNote,
}: {
  outcome: ScanOutcome | null;
  /** A phone: a bundle's Check in more lives here, not in the card. */
  handheld?: boolean;
  direction?: { value: ShownDirection } | undefined;
  /** A handheld: a `needs_approval` hold offers the Manager PIN tray here, not on the card. */
  approval?: DockApproval | undefined;
  approving?: boolean;
  tags?: { addTag: (() => void) | null; assignUnknown: (() => void) | null } | undefined;
  onUndo?: (() => void) | undefined;
  onRecent?: (() => void) | undefined;
  /** Add note: beside Undo. */
  onNote?: (() => void) | undefined;
}) {
  const { state, dispatch } = useScanMachine();
  if (!outcome) return null;
  if (outcome.tickets)
    return <ActionButton onClick={() => dispatch({ type: 'dismiss' })}>Cancel</ActionButton>;
  // Check in more is for entry: an Out door has no group to let in.
  const group = handheld && direction?.value !== 'out' ? groupAction(outcome) : null;
  if (group)
    return (
      <>
        <SheetRecent onUndo={onUndo} onNote={onNote} />
        <GroupDock label={group.label} />
      </>
    );
  if (outcome.kind === 'ok' && !state.prefs.holdResults)
    return <SheetRecent onUndo={onUndo} onRecent={onRecent} onNote={onNote} />;
  if (approval && outcome.reason === 'needs_approval')
    return <ApprovalDock outcome={outcome} approval={approval} busy={approving} />;
  const check =
    (outcome.reason === 'check_required' ||
      outcome.reason === 'offline_decide' ||
      outcome.reason === 'quad_listed') &&
    outcome.action;
  const verbs = check ? [] : holdVerbs(outcome);
  const unknown = tags?.assignUnknown ?? null;
  const more = Boolean(check) || verbs.length > 0 || Boolean(unknown) || Boolean(tags?.addTag);
  return (
    <>
      {unknown ? (
        <ActionButton primary variant="filled" data-testid="scan-assign-unknown" onClick={unknown}>
          <Nfc aria-hidden size={20} />
          {SCAN_TAG_COPY.menu.assign}
        </ActionButton>
      ) : null}
      {tags?.addTag ? (
        <ActionButton data-testid="scan-add-tag" onClick={tags.addTag}>
          <Nfc aria-hidden size={20} />
          {TAG_EXTRA_COPY.addTag}
        </ActionButton>
      ) : null}
      {check ? (
        <ActionButton
          onClick={() => dispatch({ type: 'override', actionId: outcome.action?.id ?? '' })}
        >
          {outcome.action?.label ?? 'Continue'}
        </ActionButton>
      ) : null}
      {verbs.map((verb) => (
        <ActionButton
          key={verb.label}
          data-testid={verb.kind === 'turn' ? `dock-tap-${verb.direction}` : 'dock-let-in'}
          onClick={() =>
            verb.kind === 'turn'
              ? dispatch({ type: 'turn', direction: verb.direction })
              : dispatch({ type: 'override', actionId: outcome.action?.id ?? '' })
          }
        >
          {verbIcon(verb)}
          {verb.label}
        </ActionButton>
      ))}
      <SheetRecent onUndo={onUndo} onNote={onNote} />
      <ActionButton
        primary={!unknown}
        variant={unknown ? 'gray' : 'filled'}
        shape={more ? 'fixed' : undefined}
        {...(unknown ? { 'data-testid': 'dock-done' } : {})}
        onClick={() => dispatch({ type: 'dismiss' })}
      >
        Done
      </ActionButton>
    </>
  );
}
