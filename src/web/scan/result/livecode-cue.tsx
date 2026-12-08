import { createPortal } from 'react-dom';
import { LiveCodeCueView } from '../ui/livecode-cue-view.tsx';
import { useCueSlot } from './cue-slot.tsx';
import { type CueOutcome, cueStatus } from './livecode-cue-status.ts';

/**
 * The LiveCode cue on the result sheet: the shared pill, portalled into the sheet's cue slot. It
 * reads `liveCode` and the reason only, and the verdict never waits for it.
 */
export function LiveCodeCue({ outcome, admit }: { outcome: CueOutcome; admit: boolean }) {
  const slot = useCueSlot();
  const status = cueStatus(outcome);
  if (!status) return null;
  const node = <LiveCodeCueView status={status} admit={admit} />;
  if (!slot) return node;
  return slot.el ? createPortal(node, slot.el) : null;
}
