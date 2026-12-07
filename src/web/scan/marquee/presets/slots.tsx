import type { LayerContent } from '../content.ts';
import './slots.css';

/** Where the reader cue (MQ5) sits on an idle screen; empty until it is passed in. */
export function CueSlot({ c }: { c: LayerContent }) {
  return (
    <div className="mq-slot-cue" data-empty={c.cue ? undefined : ''}>
      {c.cue}
    </div>
  );
}

/** Where the info modules (MQ7, "Accepted here") sit; empty until they are passed in. */
export function ModulesSlot({ c }: { c: LayerContent }) {
  return (
    <div className="mq-slot-modules" data-empty={c.modules ? undefined : ''}>
      {c.modules}
    </div>
  );
}
