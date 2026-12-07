import type { ReactNode } from 'react';
import type { ShownDirection } from './machine/direction-view.ts';
import type { ScanOutcome } from './machine/types.ts';
import { SheetActions } from './result/sheet-actions.tsx';
import type { DockApproval } from './ui/approval-dock.tsx';

/** What the result sheet's action row holds: the practice coach, a tag flow's own row, or the door's. */
export function LoopActions({
  coach,
  tagRow,
  look,
  ...rest
}: {
  coach: ReactNode;
  /** A tag flow's own actions replace the door's. */
  tagRow: ReactNode;
  /** Look up's own row while its card is up. */
  look?: ReactNode;
  outcome: ScanOutcome | null;
  handheld: boolean;
  direction: { value: ShownDirection; onCycle?: () => void } | undefined;
  approval: DockApproval | undefined;
  approving: boolean;
  tags: { addTag: (() => void) | null; assignUnknown: (() => void) | null };
  onUndo: (() => void) | undefined;
  onRecent: () => void;
  /** Add note beside Undo on a verdict. */
  onNote?: (() => void) | undefined;
}) {
  return (
    <>
      {coach}
      {tagRow ?? look ?? <SheetActions {...rest} />}
    </>
  );
}
